// The runner: lanes, limits, leases, and what each kind of failure does.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../apps/server/core/db/open.ts'
import { addItem, deleteItem } from '../../../apps/server/core/db/items.ts'
import * as jobs from '../../../apps/server/core/db/jobs.ts'
import type { Job, Kind } from '../../../apps/server/core/db/jobs.ts'
import { progress } from '../../../apps/server/core/db/job-progress.ts'
import { startJobs, stopJobs, settled } from '../../../apps/server/core/jobs.ts'
import type { Handlers } from '../../../apps/server/core/jobs.ts'
import { RemoteError } from '../../../apps/server/ai/providers/remote-http.ts'
import { FeatureDisabledError } from '../../../apps/server/ai/roles.ts'
import { setAiCredentials } from '../../../apps/server/config.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})
afterEach(async () => {
  await stopJobs()
  setAiCredentials(null)
})

const done = (job: Job) => void jobs.finish(job, () => {})
const handlers = (over: Partial<Handlers>): Handlers => ({
  fetch: async job => done(job),
  image: async job => done(job),
  extract: async job => done(job),
  label: async job => done(job),
  sort: async job => done(job),
  index: async job => done(job),
  read: async job => done(job),
  points: async job => done(job),
  transcribe: async job => done(job),
  ...over,
})
let n = 0
function queue(kind: Kind, url = `https://x/${++n}`) {
  const { id } = addItem(u, { type: 'link', url, title: 't' })
  jobs.queue(u, id, kind, { priority: 30, reason: 'save' })
  return id
}
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms))
async function until(ok: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (ok()) return
    await tick()
  }
  assert.fail(`never happened: ${what}`)
}
const idle = () => progress(u).waiting + progress(u).running === 0

// Runs every queued job through a handler that holds for a moment, and answers
// the most that ran at once.
async function mostAtOnce(kind: Kind, count: number, url?: () => string) {
  let running = 0
  let most = 0
  const hold = async (job: Job) => {
    most = Math.max(most, ++running)
    await tick()
    running--
    done(job)
  }
  for (let i = 0; i < count; i++) queue(kind, url?.())
  startJobs(handlers({ [kind]: hold }))
  await until(idle, 'all work done')
  return most
}

const left = (user: string) => {
  const { old: _, ...work } = progress(user)
  return work
}

test('web pages are fetched four at a time, Instagram one', async () => {
  assert.equal(await mostAtOnce('fetch', 12), 4)
  await stopJobs()
  let code = 0
  assert.equal(await mostAtOnce('fetch', 4, () => `https://www.instagram.com/p/c${++code}/`), 1)
})

test('AI work runs four at a time, or one when the language model is Ollama', async () => {
  assert.equal(await mostAtOnce('label', 12), 4)
  await stopJobs()
  setAiCredentials({ baseUrl: 'http://localhost:11434/v1', apiKey: null, providerId: 'ollama-local' })
  assert.equal(await mostAtOnce('label', 4), 1)
})

test('a job queued while the runner is idle starts at once', async () => {
  startJobs(handlers({}), { sleep: () => new Promise(() => {}) })
  await tick()
  const id = queue('fetch')
  await settled(id, 'fetch')
  assert.ok(idle())
})

test('settled answers after a failure too', async () => {
  startJobs(handlers({ image: async () => Promise.reject(new Error('no')) }))
  const id = queue('image')
  await settled(id, 'image')
  assert.equal(progress(u).failed, 1)
})

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })

test('404 fails at once; 429 waits a minute; an open circuit uses up no try', async () => {
  const at = 5_000
  const outcome = async (error: Error) => {
    _useMemoryDb()
    u = ownerId()
    const id = queue('label')
    startJobs(handlers({ label: async () => Promise.reject(error) }), { now: () => at })
    await settled(id, 'label')
    await stopJobs()
    const r = db().prepare('SELECT state, attempts, run_after FROM jobs').get()
    return [r?.state, r?.attempts, r?.run_after]
  }
  assert.deepEqual(await outcome(httpError(404)), ['failed', 1, 0])
  assert.deepEqual(await outcome(httpError(429)), ['waiting', 1, at + 60_000])
  assert.deepEqual(await outcome(Object.assign(new Error('busy'), { transient: true })), ['waiting', 1, at + 60_000])
  assert.deepEqual(await outcome(new FeatureDisabledError('llm', { code: 'circuit_open' })), [
    'waiting',
    0,
    at + 60_000,
  ])
})

test('a provider that is out of reach, out of credit or refuses the key uses up no try either', async () => {
  for (const code of ['endpoint_unreachable', 'rate_limited', 'auth_failed', 'model_not_found']) {
    _useMemoryDb()
    u = ownerId()
    const id = queue('label')
    startJobs(handlers({ label: async () => Promise.reject(new RemoteError(code, code)) }), { now: () => 5_000 })
    await settled(id, 'label')
    await stopJobs()
    const r = db().prepare('SELECT state, attempts, run_after FROM jobs').get()
    assert.deepEqual([r?.state, r?.attempts, r?.run_after], ['waiting', 0, 65_000], code)
  }
})

test('an error while recording a failure is logged, and the work goes on', async () => {
  const bad = queue('fetch')
  const good = queue('label')
  startJobs(handlers({ fetch: async () => Promise.reject(httpError(404)) }), {
    onFail: () => {
      throw new Error('disk is full')
    },
    sleep: () => tick(1),
  })
  await Promise.all([settled(bad, 'fetch'), settled(good, 'label')])
  assert.equal(db().prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'fetch'").get()?.n, 1, 'and it is not lost')
})

test('a database that cannot be read for a moment does not end the runner', async () => {
  startJobs(handlers({}), { sleep: () => tick(1) })
  await tick()
  db().exec('ALTER TABLE jobs RENAME TO away')
  await tick(20)
  db().exec('ALTER TABLE away RENAME TO jobs')
  await settled(queue('fetch'), 'fetch')
  assert.ok(idle())
})

test('a job that keeps taking the server down with it is given up on', () => {
  queue('fetch')
  for (let i = 0; i < 5; i++) {
    assert.ok(jobs.claim('web', 1_000), `start ${i}`)
    jobs.reclaimExpired(Number.MAX_SAFE_INTEGER)
  }
  assert.ok(jobs.claim('web', 1_000))
  jobs.reclaimExpired(Number.MAX_SAFE_INTEGER)
  assert.deepEqual(left(u), { waiting: 0, running: 0, failed: 1 })
})

test('after the computer has slept, running jobs are kept and not started twice', async () => {
  let clock = 1_000
  let starts = 0
  const id = queue('label')
  startJobs(
    handlers({
      label: async job => {
        starts++
        await tick(40)
        done(job)
      },
    }),
    { now: () => clock, sleep: () => tick(1) },
  )
  await until(() => starts === 1, 'started')
  clock += 6 * 60_000
  await settled(id, 'label')
  assert.equal(starts, 1)
})

test('a failure is told to the caller, who may queue what comes next', async () => {
  const failed: string[] = []
  const id = queue('fetch')
  startJobs(handlers({ fetch: async () => Promise.reject(httpError(404)) }), { onFail: job => failed.push(job.itemId) })
  await settled(id, 'fetch')
  assert.deepEqual(failed, [id])
})

test('stopJobs waits for what is running and starts nothing more', async () => {
  // Held on a promise, not a timer: a 20ms job against a 5ms wait let a loaded
  // machine finish the first four and start the rest before stopJobs (8 !== 4).
  let started = 0
  let finished = 0
  let release = () => {}
  const held = new Promise<void>(r => {
    release = r
  })
  const slow = async (job: Job) => {
    started++
    await held
    finished++
    done(job)
  }
  for (let i = 0; i < 8; i++) queue('fetch')
  startJobs(handlers({ fetch: slow }))
  await until(() => started === 4, 'four running')
  const stopped = stopJobs()
  release()
  await stopped
  assert.equal(finished, 4)
  assert.deepEqual(left(u), { waiting: 4, running: 0, failed: 0 })
})

test('a long job keeps its lease while it runs', async () => {
  let clock = 1_000
  const id = queue('fetch')
  let release = () => {}
  let kept: boolean | null = null
  startJobs(
    handlers({
      fetch: async job => {
        await new Promise<void>(r => {
          release = r
        })
        kept = jobs.finish(job, () => {})
      },
    }),
    { now: () => clock, sleep: () => tick(1) },
  )
  await until(() => progress(u).running === 1, 'claimed')
  // Twenty minutes pass, a minute at a time, as the idle loops tick.
  for (let i = 0; i < 20; i++) {
    clock += 60_000
    await tick(6)
  }
  release()
  await settled(id, 'fetch')
  assert.equal(kept, true)
})

test('a dead process’s jobs are picked up by the next one without waiting out their lease', async () => {
  const id = queue('fetch')
  assert.ok(jobs.claim('web', Date.now()))
  startJobs(handlers({}))
  await settled(id, 'fetch')
  assert.ok(idle())
})

test('starting on a database that refuses writes is logged, not fatal', async () => {
  queue('fetch')
  assert.ok(jobs.claim('web', 1_000))
  db().exec("CREATE TRIGGER full BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END")
  startJobs(handlers({}), { sleep: () => tick(1) })
  await tick(10)
  db().exec('DROP TRIGGER full')
  await settled(queue('fetch'), 'fetch')
})

test('waiting for a job whose item is deleted first does not wait for ever', async () => {
  startJobs(handlers({ fetch: () => tick(30).then(() => {}) }), { sleep: () => tick(1) })
  const id = queue('fetch', 'https://www.instagram.com/p/a/')
  const waiting = settled(id, 'fetch')
  deleteItem(u, id)
  await waiting
})

// The PDF reader holds a whole document in memory: one at a time.
test('a read job goes to the file lane and only one runs at a time', async () => {
  assert.equal(await mostAtOnce('read', 4), 1)
  queue('read')
  assert.deepEqual(
    db()
      .prepare("SELECT lane FROM jobs WHERE kind = 'read'")
      .all()
      .map(r => r.lane),
    ['file'],
  )
})
