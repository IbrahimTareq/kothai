// Each press of "Sort my saves" (core/sort-library.ts): how far it is, and what
// it filed, which is what taking it back needs.
import { randomUUID } from 'node:crypto'
import { db } from './open.ts'

export interface FiledSpace {
  id: string
  added: string[]
  later?: string[] // new saves sorted into it since, for one the press made
  wereOut: string[] // taken out by hand before that
  made: { name: string; description: string } | null // as it was made, when it is new
}
interface Sort {
  id: string
  state: 'running' | 'done' | 'failed' | 'undone'
  at: string
  done: number
  total: number
  error: string | null
  filed: FiledSpace[]
}

export function createSort(userId: string, total: number): string {
  const id = randomUUID()
  db()
    .prepare("INSERT INTO sorts (id, user_id, state, at, total) VALUES (?, ?, 'running', ?, ?)")
    .run(id, userId, new Date().toISOString(), total)
  return id
}

// `filed`: the newest one that put anything anywhere. A press that failed, or
// found nothing new, must not take the Undo of the one before with it.
export function latestSort(userId: string, { filed = false } = {}): Sort | null {
  const which = filed ? "AND state = 'done' AND filed <> '[]'" : ''
  const r = db().prepare(`SELECT * FROM sorts WHERE user_id = ? ${which} ORDER BY seq DESC LIMIT 1`).get(userId)
  return r
    ? {
        id: String(r.id),
        // The schema's CHECK holds it to these.
        state: r.state as Sort['state'],
        at: String(r.at),
        done: Number(r.done),
        total: Number(r.total),
        error: r.error === null ? null : String(r.error),
        filed: JSON.parse(String(r.filed)),
      }
    : null
}

export function saveSort({ id, state, done, error, filed }: Sort): void {
  db()
    .prepare('UPDATE sorts SET state = ?, done = ?, error = ?, filed = ? WHERE id = ?')
    .run(state, done, error, JSON.stringify(filed), id)
}

// A press lives in memory until it files everything at once, so one the server
// stopped in filed nothing. Left as running, no other could ever start.
export const failStopped = (): void => {
  db().exec("UPDATE sorts SET state = 'failed', error = 'Kothai was restarted' WHERE state = 'running'")
}

// Not patchItem: nothing a client shows has changed, and a new rev on every save
// would send each of them the whole library again.
export const markSorted = (userId: string, itemIds: string[]): void => {
  db()
    .prepare('UPDATE items SET sorted_at = ? WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))')
    .run(new Date().toISOString(), userId, JSON.stringify(itemIds))
}
