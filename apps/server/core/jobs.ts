// Runs the stored job list (db/jobs.ts). Five lanes: web pages four at a time,
// Instagram one at a time (links/post.ts spaces the requests), AI four at
// a time, file reading one at a time (a PDF is held whole in memory), and audio one
// at a time (an episode is minutes of ffmpeg and hundreds of megabytes).
import { getAiConfig } from '../config.ts'
import { isTransient } from '../links/fetch.ts'
import { withTrigger } from '../ai/usage.ts'
import { claim, fail, onQueued, postpone, reclaimExpired, renew } from './db/jobs.ts'
import type { Job, Kind, Lane } from './db/jobs.ts'
import { jobKinds } from './db/job-progress.ts'
import { transaction } from './db/open.ts'

// A handler does one job and ends it with finish() from db/jobs.ts. Throwing
// is how it says the job failed.
export type Handlers = Record<Kind, (job: Job) => Promise<void>>

interface Options {
  // Called as part of the same change that records a failure, to queue what
  // the item can still get without it.
  onFail?: (job: Job) => void
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

// How often an idle lane looks again, for jobs whose time has come.
const LOOK_MS = 1_000
const RENEW_WITHIN_MS = 4 * 60_000
// As long as the provider's own circuit stays open (ai/circuit.ts).
const PROVIDER_DOWN_MS = 60_000

// A local Ollama runs one request at a time: sent four, three wait inside it
// until they time out. Set by address, an environment variable names no
// provider, so its usual port counts too.
export function aiLimit(): number {
  const { providerId, baseUrl } = getAiConfig().roles.llm
  const local = providerId === 'ollama-local' || (baseUrl && URL.canParse(baseUrl) && new URL(baseUrl).port === '11434')
  return local ? 1 : 4
}

const LIMIT: Record<Lane, () => number> = {
  web: () => 4,
  instagram: () => 1,
  ai: aiLimit,
  file: () => 1,
  audio: () => 1,
}

let stopping = true
let lanes: Promise<void>[] = []
let ring = () => {}
const waiters = new Map<string, (() => void)[]>()

export function startJobs(
  handlers: Handlers,
  { onFail = () => {}, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms).unref()) }: Options = {},
): void {
  if (!stopping) return
  stopping = false
  // Every running job belongs to a server that is no longer here: there is
  // only ever one. Waiting out its lease would stall an import for minutes.
  try {
    reclaimExpired(Number.MAX_SAFE_INTEGER)
  } catch (e) {
    // A full disk, say. Their leases bring them back instead.
    console.error('[jobs] could not pick up what was running:', e instanceof Error ? e.message : e)
  }

  let toll = () => {}
  const hang = () =>
    new Promise<void>(resolve => {
      toll = resolve
    })
  let bell = hang()
  ring = () => {
    toll()
    bell = hang()
  }
  onQueued(() => ring())

  // Nothing in here may throw: with nobody to catch it, it would end the whole
  // server. On a full disk that was a restart loop, and a person who could not
  // open Kothai to see why.
  async function run(job: Job) {
    try {
      await withTrigger(job.reason, () => handlers[job.kind](job))
    } catch (e) {
      console.error(`[jobs] ${job.kind} failed for ${job.itemId}:`, e instanceof Error ? e.message : e)
      try {
        transaction(() => {
          const verdict = judge(e)
          if (verdict === 'provider down') postpone(job, now() + PROVIDER_DOWN_MS)
          else fail(job, e, { transient: verdict === 'may pass' }, now())
          onFail(job)
        })
      } catch (why) {
        // Still marked as running, so its lease brings it back.
        console.error('[jobs] could not record that:', why instanceof Error ? why.message : why)
      }
    }
  }

  // Every lane's running jobs, renewed together before any lane takes back an
  // expired one. Each lane minding only its own, a computer waking from sleep
  // had one lane hand out again what another was still working on.
  const held = new Set<Job>()
  function next(lane: Lane): Job | null {
    for (const job of held) if (job.leaseUntil - now() < RENEW_WITHIN_MS) renew(job, now())
    reclaimExpired(now())
    return claim(lane, now())
  }

  async function lane(name: Lane) {
    const running = new Set<Promise<void>>()
    while (!stopping) {
      // Taken before looking: a job queued between the look and the wait would
      // otherwise ring a bell nobody is listening to yet.
      const rung = bell
      let job: Job | null = null
      try {
        tellOfDeleted()
        if (running.size < LIMIT[name]()) job = next(name)
      } catch (e) {
        console.error('[jobs] could not read the job list:', e instanceof Error ? e.message : e)
      }
      if (!job) {
        await Promise.race([rung, sleep(LOOK_MS)])
        continue
      }
      const mine = job
      held.add(mine)
      const work = run(mine).finally(() => {
        running.delete(work)
        held.delete(mine)
        const key = `${mine.itemId} ${mine.kind}`
        for (const tell of waiters.get(key) ?? []) tell()
        waiters.delete(key)
        ring()
      })
      running.add(work)
    }
    await Promise.all(running)
  }
  lanes = (['web', 'instagram', 'ai', 'file', 'audio'] as const).map(lane)
}

// Starts nothing more, and waits for what is running.
export async function stopJobs(): Promise<void> {
  stopping = true
  ring()
  await Promise.all(lanes)
  lanes = []
}

// A job goes with its item, and then never runs: whoever opened a post and
// deleted it at once was left waiting for its slides for good.
function tellOfDeleted(): void {
  for (const [key, tell] of waiters) {
    const [itemId, kind] = key.split(' ')
    if (jobKinds(itemId).has(kind as Kind)) continue
    waiters.delete(key)
    for (const done of tell) done()
  }
}

// When the next run of this job is over, whichever way it went. For a person
// waiting on it; queue the job first.
export const settled = (itemId: string, kind: Kind): Promise<void> =>
  new Promise(resolve => {
    const key = `${itemId} ${kind}`
    waiters.set(key, [...(waiters.get(key) ?? []), resolve])
  })

// Answers that are about the provider, its key or the account, and say nothing
// about the item (ai/providers/remote-http.ts). An outage over a weekend, or a
// key that was refused, once used up every waiting item's tries one by one.
const PROVIDER = ['circuit_open', 'endpoint_unreachable', 'auth_failed', 'rate_limited', 'model_not_found']

// What a failure means for the job. The AI provider marks its own errors; a web
// request carries its status.
function judge(e: unknown): 'provider down' | 'may pass' | 'final' {
  const { code, transient } = (typeof e === 'object' && e !== null ? e : {}) as { code?: unknown; transient?: unknown }
  if (typeof code === 'string' && PROVIDER.includes(code)) return 'provider down'
  const passes = typeof transient === 'boolean' ? transient : isTransient(e)
  return passes ? 'may pass' : 'final'
}
