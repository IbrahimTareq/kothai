// Looking at the job list from outside the runner: how much is left, what an
// item has, and what a person is looking at now.
import { db } from './open.ts'
import { PRIORITY } from './jobs.ts'
import type { Kind } from './jobs.ts'

// The items on screen: their fetches go ahead of the rest of an import, so
// pictures appear where someone is looking.
export const prioritize = (userId: string, itemIds: string[]): number =>
  Number(
    db()
      .prepare(
        `UPDATE jobs SET priority = max(priority, ?) WHERE user_id = ? AND kind = 'fetch' AND state = 'waiting'
           AND item_id IN (SELECT value FROM json_each(?))`,
      )
      .run(PRIORITY.now, userId, JSON.stringify(itemIds)).changes,
  )

// `old`: saves never read for what they name, not about to be, and not sorted out
// as naming nothing.
export function progress(userId: string): { waiting: number; running: number; failed: number; old: number } {
  const out = { waiting: 0, running: 0, failed: 0, old: 0 }
  for (const r of db().prepare('SELECT state, count(*) AS n FROM jobs WHERE user_id = ? GROUP BY state').all(userId))
    out[r.state as keyof typeof out] = Number(r.n)
  const old = db().prepare(
    `SELECT count(*) AS n FROM items i WHERE user_id = ? AND deleted_at IS NULL AND extracted_at IS NULL
       AND glanced_at IS NULL AND likely IS NOT 0 AND NOT EXISTS (SELECT 1 FROM jobs WHERE item_id = i.id AND (kind = 'extract' OR (kind IN ('fetch', 'read', 'label') AND state <> 'failed')))`,
  )
  out.old = Number(old.get(userId)?.n)
  return out
}

// The kinds an item has any job for, failed ones included.
export const jobKinds = (itemId: string): Set<Kind> =>
  new Set(
    db()
      .prepare('SELECT kind FROM jobs WHERE item_id = ?')
      .all(itemId)
      .map(r => r.kind as Kind),
  )

// How an item's job of one kind stands: a failed one is replaced, so there is at
// most the one waiting beside the one running.
export const jobState = (itemId: string, kind: Kind): string | null => {
  const r = db().prepare('SELECT state FROM jobs WHERE item_id = ? AND kind = ? LIMIT 1').get(itemId, kind)
  return r ? String(r.state) : null
}

// Items with a job of one of these kinds still to run, or with `failed`, given up on
// too.
export const itemsWith = (kinds: Kind[], { failed = false } = {}): Set<string> =>
  new Set(
    db()
      .prepare("SELECT item_id FROM jobs WHERE kind IN (SELECT value FROM json_each(?)) AND (state <> 'failed' OR ?)")
      .all(JSON.stringify(kinds), Number(failed))
      .map(r => String(r.item_id)),
  )

// Whether the whole library is still being indexed, for a model that is new to
// it. Not a single item: a save would otherwise turn search by meaning off for a
// moment, and one that keeps failing would for a day.
export const indexingLibrary = (userId: string): boolean =>
  db()
    .prepare(
      `SELECT 1 FROM jobs WHERE user_id = ? AND kind = 'index' AND state <> 'failed' AND attempts = 0
         AND reason IN ('boot', 'reembed') LIMIT 1`,
    )
    .get(userId) !== undefined
