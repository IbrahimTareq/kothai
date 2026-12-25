// The stored job list: what is claimed first, and what survives a failure.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'
import { addItem, deleteItem, getItem, patchItem } from '../../../../apps/server/core/db/items.ts'
import * as jobs from '../../../../apps/server/core/db/jobs.ts'
import type { Job, Kind } from '../../../../apps/server/core/db/jobs.ts'
import { prioritize, progress } from '../../../../apps/server/core/db/job-progress.ts'

let u = ''
let n = 0
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})
const item = (url = `https://x/${++n}`) => addItem(u, { type: 'link', url, title: 'before' }).id
const { now: NOW, edit, bulk } = jobs.PRIORITY
const queue = (id: string, kind: Kind, priority = NOW) => jobs.queue(u, id, kind, { priority, reason: 'save' })
function claim(lane: jobs.Lane, at = 1_000): Job {
  const job = jobs.claim(lane, at)
  assert.ok(job, `nothing to claim in ${lane}`)
  return job
}
const rows = () =>
  db()
    .prepare('SELECT kind, state, attempts, run_after, priority, error FROM jobs ORDER BY id')
    .all()
    .map(r => ({ ...r }))

test('work goes to the lane it belongs to', () => {
  const ig = item('https://www.instagram.com/reel/abc/')
  const web = item()
  for (const id of [ig, web]) for (const kind of ['fetch', 'label', 'index'] as const) queue(id, kind)
  queue(web, 'image')
  const lanes = db()
    .prepare('SELECT item_id, kind, lane FROM jobs')
    .all()
    .map(r => `${r.item_id === ig ? 'ig' : 'web'} ${r.kind} ${r.lane}`)
  assert.deepEqual(lanes.sort(), [
    'ig fetch instagram',
    'ig index ai',
    'ig label ai',
    'web fetch web',
    'web image web',
    'web index ai',
    'web label ai',
  ])
})

test('a person’s save is claimed before 1,000 imported items', () => {
  for (let i = 0; i < 1000; i++) queue(item(), 'fetch', bulk)
  const mine = item()
  queue(mine, 'fetch')
  assert.equal(claim('web').itemId, mine)
})

test('queuing again keeps one waiting job, its place, and the higher priority', () => {
  const a = item()
  const b = item()
  queue(a, 'index', bulk)
  queue(b, 'index', edit)
  queue(a, 'index', edit)
  queue(a, 'index', bulk)
  assert.equal(rows().length, 2)
  assert.equal(claim('ai').itemId, a)
})

test('a job for an item that does not exist is not queued', () => {
  queue('nope', 'fetch')
  jobs.queue('other', item(), 'fetch', { priority: NOW, reason: 'save' })
  assert.deepEqual(rows(), [])
})

test('a throw inside save leaves the job running and nothing written', () => {
  const id = item()
  queue(id, 'label')
  const job = claim('ai')
  assert.throws(() =>
    jobs.finish(job, () => {
      patchItem(u, id, { title: 'half' })
      throw new Error('no')
    }),
  )
  assert.equal(getItem(u, id)?.title, 'before')
  assert.equal(rows()[0].state, 'running')
  assert.equal(
    jobs.finish(job, () => patchItem(u, id, { title: 'whole' })),
    true,
  )
  assert.equal(getItem(u, id)?.title, 'whole')
  assert.deepEqual(rows(), [])
})

test('an edit while the item is being indexed queues exactly one more pass, after this one', () => {
  const id = item()
  queue(id, 'index')
  const first = claim('ai')
  queue(id, 'index', edit)
  queue(id, 'index', edit)
  assert.equal(jobs.claim('ai', 1_000), null, 'never two of one kind at once for an item')
  jobs.finish(first, () => {})
  const second = claim('ai')
  assert.notEqual(second.id, undefined)
  jobs.finish(second, () => {})
  assert.equal(jobs.claim('ai', 1_000), null)
})

test('an expired lease is claimed again, and its late finish is ignored', () => {
  const id = item()
  queue(id, 'fetch')
  const slow = claim('web', 1_000)
  jobs.reclaimExpired(slow.leaseUntil - 1)
  assert.equal(jobs.claim('web', 2_000), null, 'still held')
  const later = slow.leaseUntil + 1
  jobs.reclaimExpired(later)
  const again = claim('web', later)
  assert.equal(
    jobs.finish(slow, () => patchItem(u, id, { title: 'late' })),
    false,
  )
  jobs.fail(slow, new Error('late'), { transient: false }, later)
  assert.equal(getItem(u, id)?.title, 'before')
  assert.equal(
    jobs.finish(again, () => patchItem(u, id, { title: 'on time' })),
    true,
  )
  assert.equal(getItem(u, id)?.title, 'on time')
})

test('renewing keeps a long job its own', () => {
  queue(item(), 'fetch')
  const job = claim('web', 1_000)
  const first = job.leaseUntil
  assert.equal(jobs.renew(job, first - 10), true)
  jobs.reclaimExpired(first + 1)
  assert.equal(
    jobs.finish(job, () => {}),
    true,
  )
})

test('an item deleted while its job runs: the result is thrown away', () => {
  const id = item()
  queue(id, 'fetch')
  const job = claim('web')
  deleteItem(u, id)
  let saved = false
  assert.equal(
    jobs.finish(job, () => {
      saved = true
    }),
    false,
  )
  assert.equal(saved, false)
  assert.equal(getItem(u, id), null)
})

const left = () => {
  const { old: _, ...work } = progress(u)
  return work
}

test('a failure that passes is tried again after 1 min, 10 min, 1 h, 6 h and 24 h, then given up on', () => {
  const id = item()
  queue(id, 'fetch')
  let at = 1_000
  const waits: number[] = []
  for (let i = 0; i < 5; i++) {
    const job = claim('web', at)
    jobs.fail(job, new Error('HTTP 429'), { transient: true }, at)
    const next = Number(rows()[0].run_after)
    assert.equal(jobs.claim('web', next - 1), null)
    waits.push((next - at) / 60_000)
    at = next
  }
  assert.deepEqual(waits, [1, 10, 60, 360, 1440])
  jobs.fail(claim('web', at), new Error('HTTP 429'), { transient: true }, at)
  assert.deepEqual(left(), { waiting: 0, running: 0, failed: 1 })
  assert.equal(rows()[0].error, 'HTTP 429')
  assert.equal(getItem(u, id)?.fetchTries, 6)
})

test('a definite no fails at once, and "try again" gives it a fresh start', () => {
  queue(item(), 'fetch')
  jobs.fail(claim('web'), new Error('HTTP 404'), { transient: false }, 1_000)
  assert.deepEqual(left(), { waiting: 0, running: 0, failed: 1 })
  assert.equal(jobs.claim('web', Number.MAX_SAFE_INTEGER), null)
  assert.equal(jobs.retryFailed('other'), 0)
  assert.equal(jobs.retryFailed(u), 1)
  assert.equal(claim('web').attempts, 0)
})

test('queuing a failed job again replaces the failure', () => {
  const id = item()
  queue(id, 'fetch')
  jobs.fail(claim('web'), new Error('no'), { transient: false }, 1_000)
  queue(id, 'fetch')
  assert.deepEqual(left(), { waiting: 1, running: 0, failed: 0 })
})

test('a job that fails while a newer one waits gives way to it', () => {
  const id = item()
  for (const transient of [true, false]) {
    queue(id, 'index')
    const job = claim('ai')
    queue(id, 'index', edit)
    jobs.fail(job, new Error('x'), { transient }, 1_000)
    assert.deepEqual(left(), { waiting: 1, running: 0, failed: 0 })
    jobs.finish(claim('ai'), () => {})
  }
  queue(id, 'index')
  const lost = claim('ai')
  queue(id, 'index')
  jobs.reclaimExpired(lost.leaseUntil + 1)
  assert.deepEqual(left(), { waiting: 1, running: 0, failed: 0 })
})

test('putting off a kind of work moves all of it, without using up a try', () => {
  const a = item()
  const b = item()
  queue(a, 'label')
  queue(b, 'label')
  queue(b, 'index')
  jobs.postpone(claim('ai'), 61_000)
  assert.deepEqual(
    rows().map(r => [r.kind, r.state, r.attempts, r.run_after]),
    [
      ['label', 'waiting', 0, 61_000],
      ['label', 'waiting', 0, 61_000],
      ['index', 'waiting', 0, 0],
    ],
  )
  assert.equal(claim('ai').kind, 'index')
  assert.equal(jobs.claim('ai', 60_999), null)
  assert.equal(claim('ai', 61_000).itemId, a)
})

test('an item is pending until its work is done, fails, or is put off, and clients hear of each', () => {
  const pending = (id: string) => getItem(u, id)?.pending
  const rev = (id: string) => getItem(u, id)?.rev ?? 0
  const a = item()
  const b = item()
  const c = item()
  assert.equal(pending(a), false)
  queue(a, 'index')
  assert.equal(pending(a), false, 'indexing shows nothing to anyone')
  jobs.finish(claim('ai'), () => {})
  queue(a, 'fetch')
  queue(b, 'label')
  queue(c, 'label')
  assert.deepEqual([pending(a), pending(b), pending(c)], [true, true, true])
  const before = [a, b, c].map(rev)
  jobs.fail(claim('web'), new Error('HTTP 500'), { transient: true }, 1_000)
  jobs.postpone(claim('ai'), 61_000)
  assert.deepEqual([pending(a), pending(b), pending(c)], [false, false, false])
  assert.ok([a, b, c].every((id, i) => rev(id) > before[i]))
})

test('prioritize moves the visible items’ fetches up, and only those', () => {
  const ids = [item(), item(), item()]
  for (const id of ids) queue(id, 'fetch', bulk)
  queue(ids[2], 'label', bulk)
  assert.equal(prioritize('other', [ids[2]]), 0)
  assert.equal(prioritize(u, [ids[2], 'unknown']), 1)
  assert.equal(claim('web').itemId, ids[2])
  assert.equal(claim('ai').priority, bulk)
})

test('a person’s request takes over a job Kothai had queued by itself, and gives it a fresh start', () => {
  const id = item()
  jobs.queue(u, id, 'fetch', { priority: bulk, reason: 'boot' })
  jobs.fail(claim('web'), new Error('HTTP 500'), { transient: true }, 1_000)
  jobs.queue(u, id, 'fetch', { priority: NOW, reason: 'retag' })
  const job = claim('web')
  assert.deepEqual([job.reason, job.priority, job.attempts], ['retag', NOW, 0])
  // And not the other way round.
  const other = item()
  jobs.queue(u, other, 'fetch', { priority: NOW, reason: 'save' })
  jobs.queue(u, other, 'fetch', { priority: bulk, reason: 'boot' })
  assert.equal(claim('web').reason, 'save')
})

test('a points job goes on the ai lane', () => {
  const ig = item('https://www.instagram.com/p/abc/')
  queue(ig, 'points')
  assert.equal(claim('ai').kind, 'points')
})
