// The stored job list: every piece of background work, one row each. It
// replaced five in-memory queues and timers that each forgot their work when
// the server stopped; a month-old import once still had 1,596 of 1,885 items
// marked as in progress, with nothing left that would ever finish them.
//
// A job is waiting, running or failed. A finished one is deleted. For one item
// and kind there is at most one waiting and one running, so an edit made while
// an item is being indexed queues one more pass and is never lost.
import { db, nextRev, transaction } from './open.ts'
import { touchItem } from './items.ts'
import type { Trigger } from '../../ai/usage.ts'

export type Kind = 'fetch' | 'image' | 'extract' | 'label' | 'index' | 'read' | 'points' | 'transcribe' | 'sort'
export type Lane = 'web' | 'instagram' | 'ai' | 'file' | 'audio'

// What a person is looking at and waiting for, then what they just did, then
// edits, then imports and bulk work.
export const PRIORITY = { waitedFor: 40, now: 30, edit: 20, bulk: 10 }

export interface Job {
  id: number
  userId: string
  itemId: string
  kind: Kind
  priority: number
  attempts: number // how many times it has failed so far
  reason: Trigger // what set it off, for the usage panel
  leaseUntil: number
}

const LEASE_MS = 5 * 60_000
const MINUTE = 60_000
const BACKOFF_MS = [MINUTE, 10 * MINUTE, 60 * MINUTE, 360 * MINUTE, 1440 * MINUTE]

let queued = () => {}
// The runner's bell, so a save starts at once instead of at its next look.
export function onQueued(fn: () => void): void {
  queued = fn
}

// A job already waiting keeps its place in the line and takes the more urgent
// of the two priorities and start times. It also becomes the newer request's: a
// "Re-tag" that met a fetch Kothai had queued by itself was once carried out as
// that, and labelled nothing. Never the other way round. A failed one is
// replaced.
export function queue(
  userId: string,
  itemId: string,
  kind: Kind,
  { priority, reason, runAfter = 0 }: { priority: number; reason: Trigger; runAfter?: number },
): void {
  transaction(() => {
    db().prepare("DELETE FROM jobs WHERE item_id = ? AND kind = ? AND state = 'failed'").run(itemId, kind)
    // canonical_url starts "instagram:" for exactly the links that hold a post
    // (links/canonical.ts). Those go one at a time: Instagram blocks an
    // address that asks faster.
    db()
      .prepare(
        `INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, run_after, reason)
         SELECT user_id, id, ?1, CASE WHEN ?1 IN ('extract', 'label', 'index', 'points', 'sort') THEN 'ai' WHEN ?1 = 'read' THEN 'file'
             WHEN ?1 = 'transcribe' THEN 'audio'
             WHEN canonical_url LIKE 'instagram:%' AND ?1 <> 'image' THEN 'instagram' ELSE 'web' END, ?2, 'waiting', ?3, ?4
           FROM items WHERE id = ?5 AND user_id = ?6 AND deleted_at IS NULL
         ON CONFLICT (item_id, kind) WHERE state = 'waiting' DO UPDATE
           SET priority = max(priority, excluded.priority), run_after = min(run_after, excluded.run_after),
             attempts = iif(excluded.reason = 'boot', attempts, 0),
             reason = iif(excluded.reason = 'boot', reason, excluded.reason)`,
      )
      .run(kind, priority, runAfter, reason, itemId, userId)
  })
  queued()
}

// The next job in a lane, now this caller's until its lease runs out.
export function claim(lane: Lane, now: number): Job | null {
  const r = db()
    .prepare(
      `UPDATE jobs SET state = 'running', lease_until = ? WHERE id = (
         SELECT id FROM jobs j WHERE lane = ? AND state = 'waiting' AND run_after <= ?
           AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.item_id = j.item_id AND r.kind = j.kind AND r.state = 'running')
         ORDER BY priority DESC, id LIMIT 1) RETURNING *`,
    )
    .get(now + LEASE_MS, lane, now)
  return r
    ? {
        id: Number(r.id),
        userId: String(r.user_id),
        itemId: String(r.item_id),
        kind: r.kind as Kind,
        priority: Number(r.priority),
        attempts: Number(r.attempts),
        reason: r.reason as Trigger,
        leaseUntil: Number(r.lease_until),
      }
    : null
}

// False once the job is someone else's: its lease ran out and it was claimed
// again, or its item was deleted. Whatever it was about to do is then void.
const holds = (job: Job): boolean =>
  db()
    .prepare("SELECT 1 FROM jobs WHERE id = ? AND item_id = ? AND state = 'running' AND lease_until = ?")
    .get(job.id, job.itemId, job.leaseUntil) !== undefined

export function renew(job: Job, now: number): boolean {
  if (!holds(job)) return false
  db()
    .prepare('UPDATE jobs SET lease_until = ? WHERE id = ?')
    .run(now + LEASE_MS, job.id)
  job.leaseUntil = now + LEASE_MS
  return true
}

const drop = (id: number) => db().prepare('DELETE FROM jobs WHERE id = ?').run(id)

// Saves a job's result and ends it as one change: a server killed here has
// either done both or neither. Answers false, having saved nothing, when the
// job is no longer this caller's, so a file it downloaded can be removed.
export function finish(job: Job, save: () => void): boolean {
  return transaction(() => {
    if (!holds(job)) return false
    drop(job.id)
    save()
    return true
  })
}

// A newer job for the same item and kind makes this one's outcome moot.
const overtaken = (job: { itemId: string; kind: string }): boolean =>
  db().prepare("SELECT 1 FROM jobs WHERE item_id = ? AND kind = ? AND state = 'waiting'").get(job.itemId, job.kind) !==
  undefined

type Row = { id: number; itemId: string; kind: string }

function putBack(job: Row, attempts: number, runAfter: number, error: string | null = null): void {
  if (overtaken(job)) drop(job.id)
  else
    db()
      .prepare(
        "UPDATE jobs SET state = 'waiting', lease_until = NULL, attempts = ?, run_after = ?, error = ? WHERE id = ?",
      )
      .run(attempts, runAfter, error, job.id)
}

function giveUp(job: Row, error: string): void {
  if (overtaken(job)) drop(job.id)
  else
    db()
      .prepare("UPDATE jobs SET state = 'failed', lease_until = NULL, attempts = attempts + 1, error = ? WHERE id = ?")
      .run(error, job.id)
}

// A failure that may pass is tried again, each time later. One that will not,
// or that has used up its tries, is kept as failed for the person to see.
export function fail(job: Job, error: unknown, { transient }: { transient: boolean }, now = Date.now()): void {
  transaction(() => {
    if (!holds(job)) return
    const message = error instanceof Error ? error.message : String(error)
    if (transient && job.attempts < BACKOFF_MS.length)
      putBack(job, job.attempts + 1, now + BACKOFF_MS[job.attempts], message)
    else giveUp(job, message)
    // A failed read is a PDF's failed fetch: not owed again.
    if (job.kind === 'fetch' || job.kind === 'read')
      db().prepare('UPDATE items SET fetch_tries = fetch_tries + 1 WHERE id = ?').run(job.itemId)
    // The item has stopped being pending, and only a new rev tells a client.
    touchItem(job.userId, job.itemId)
  })
}

// The AI provider is down, which is not this job's failure: every waiting job
// of its kind starts later, and none uses up a try. All of them, or each of a
// thousand would be claimed only to learn the same thing.
//
// Except for indexing, where only this one waits: the others still have their
// words to write, which needs no provider. Put off together, the same first
// four were tried every minute, and a library just moved stayed unsearchable
// for as long as its provider was out of reach.
export function postpone(job: Job, until: number): void {
  transaction(() => {
    if (!holds(job)) return
    if (job.kind === 'index') return putBack(job, job.attempts, until)
    putBack(job, job.attempts, 0)
    db()
      .prepare(
        `UPDATE items SET rev = ? WHERE id IN
           (SELECT item_id FROM jobs WHERE user_id = ? AND kind = ? AND state = 'waiting' AND run_after = 0)`,
      )
      .run(nextRev(), job.userId, job.kind)
    db()
      .prepare("UPDATE jobs SET run_after = max(run_after, ?) WHERE user_id = ? AND kind = ? AND state = 'waiting'")
      .run(until, job.userId, job.kind)
  })
}

// Jobs whose holder has stopped answering go back in line. That counts as a
// try: a picture that crashes the process would otherwise crash it again at
// every start, for good.
export function reclaimExpired(now: number): void {
  transaction(() => {
    for (const r of db().prepare("SELECT * FROM jobs WHERE state = 'running' AND lease_until < ?").all(now)) {
      const job = { id: Number(r.id), itemId: String(r.item_id), kind: String(r.kind) }
      const attempts = Number(r.attempts)
      if (attempts < BACKOFF_MS.length) putBack(job, attempts + 1, 0)
      else giveUp(job, 'Kothai stopped each time it worked on this')
    }
  })
}

// "Try failed again". Answers how many.
export function retryFailed(userId: string): number {
  const n = Number(
    db()
      .prepare(
        `UPDATE jobs SET state = 'waiting', attempts = 0, run_after = 0, error = NULL
           WHERE user_id = ? AND state = 'failed'`,
      )
      .run(userId).changes,
  )
  if (n) queued()
  return n
}
