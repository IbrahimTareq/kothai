// Runs the stored job list (db/jobs.ts). Three lanes: web pages four at a time,
// Instagram one at a time (links/instagram.ts spaces the requests), AI four at
// a time.
import { getAiConfig } from '../config.ts'
import { isTransient } from '../links/fetch.ts'
import { withTrigger } from '../ai/usage.ts'
import { claim, fail, onQueued, postpone, reclaimExpired, renew } from './db/jobs.ts'
import type { Job, Kind, Lane } from './db/jobs.ts'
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
function aiLimit(): number {
  const { providerId, baseUrl } = getAiConfig().roles.llm
  const local = providerId === 'ollama-local' || (baseUrl && URL.canParse(baseUrl) && new URL(baseUrl).port === '11434')
  return local ? 1 : 4
}

const LIMIT: Record<Lane, () => number> = { web: () => 4, instagram: () => 1, ai: aiLimit }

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
  reclaimExpired(Number.MAX_SAFE_INTEGER)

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

  async function run(job: Job) {
    try {
      await withTrigger(job.reason, () => handlers[job.kind](job))
    } catch (e) {
      console.error(`[jobs] ${job.kind} failed for ${job.itemId}:`, e instanceof Error ? e.message : e)
      transaction(() => {
        const verdict = judge(e)
        if (verdict === 'provider down') postpone(job, now() + PROVIDER_DOWN_MS)
        else fail(job, e, { transient: verdict === 'may pass' }, now())
        onFail(job)
      })
    }
  }

  async function lane(name: Lane) {
    const running = new Map<Job, Promise<void>>()
    while (!stopping) {
      // Taken before looking: a job queued between the look and the wait would
      // otherwise ring a bell nobody is listening to yet.
      const rung = bell
      for (const job of running.keys()) if (job.leaseUntil - now() < RENEW_WITHIN_MS) renew(job, now())
      reclaimExpired(now())
      const job = running.size < LIMIT[name]() ? claim(name, now()) : null
      if (!job) {
        await Promise.race([rung, sleep(LOOK_MS)])
        continue
      }
      const work = run(job).finally(() => {
        running.delete(job)
        const key = `${job.itemId} ${job.kind}`
        for (const tell of waiters.get(key) ?? []) tell()
        waiters.delete(key)
        ring()
      })
      running.set(job, work)
    }
    await Promise.all(running.values())
  }
  lanes = (['web', 'instagram', 'ai'] as const).map(lane)
}

// Starts nothing more, and waits for what is running.
export async function stopJobs(): Promise<void> {
  stopping = true
  ring()
  await Promise.all(lanes)
  lanes = []
}

// When the next run of this job is over, whichever way it went. For a person
// waiting on it; queue the job first.
export const settled = (itemId: string, kind: Kind): Promise<void> =>
  new Promise(resolve => {
    const key = `${itemId} ${kind}`
    waiters.set(key, [...(waiters.get(key) ?? []), resolve])
  })

// What a failure means for the job. The AI provider marks its own errors
// (ai/providers/remote-http.ts); a web request carries its status.
function judge(e: unknown): 'provider down' | 'may pass' | 'final' {
  const { code, transient } = (typeof e === 'object' && e !== null ? e : {}) as { code?: unknown; transient?: unknown }
  if (code === 'circuit_open') return 'provider down'
  const passes = typeof transient === 'boolean' ? transient : isTransient(e)
  return passes ? 'may pass' : 'final'
}
