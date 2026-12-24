// The trash: items deleted but kept whole, to be restored or wiped later
// (bringback/trash.ts). `deleted_at` is set as for any deleted item, so every
// query that hides one hides these too; `trashed` says the content is still here.
//
// Moving in or out changes `rev`, so other devices hear of it, and never
// `updated_at`: the item itself did not change.
import { selectCards, selectTrashed } from './items.ts'
import type { ItemCard } from './items.ts'
import { db, nextRev, transaction } from './open.ts'
import { dropPassages } from './passages.ts'
import { autoAdd, forgetItem } from './spaces.ts'

// The client id goes, as in deleteItem: its unique index would refuse that id's
// next save. Passages go because search reads them without asking about the
// item, and jobs because a model must not be paid to read what was thrown away.
export function trashItem(userId: string, id: string): boolean {
  return transaction(() => {
    const gone = db()
      .prepare(
        `UPDATE items SET deleted_at = ?, trashed = 1, rev = ?, client_id = NULL
           WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
      )
      .run(new Date().toISOString(), nextRev(), id, userId).changes
    if (!gone) return false
    dropPassages(id)
    db().prepare('DELETE FROM jobs WHERE item_id = ?').run(id)
    forgetItem(userId, id, { keepPlace: true })
    return true
  })
}

// Its entries were kept, so the spaces it was in have it again by themselves,
// and one whose rule has come to match takes it. Only once the item is live:
// before that autoAdd cannot see that it was removed from a space by hand, and
// nothing can be added.
function rejoinSpaces(userId: string, id: string): void {
  db()
    .prepare(
      `UPDATE spaces SET rev = ? WHERE user_id = ? AND deleted_at IS NULL
         AND id IN (SELECT space_id FROM space_items WHERE item_id = ?)`,
    )
    .run(nextRev(), userId, id)
  autoAdd(userId, id, selectCards(userId, 'AND i.id = ?', id)[0]?.tags ?? [])
}

// Only the item and its spaces. Its search index and unfinished work are the
// caller's to start again (bringback/trash.ts).
export function untrashItem(userId: string, id: string, { createdAt }: { createdAt?: string } = {}): boolean {
  return transaction(() => {
    const back = db()
      .prepare(
        `UPDATE items SET deleted_at = NULL, trashed = 0, rev = ?, created_at = coalesce(?, created_at)
           WHERE id = ? AND user_id = ? AND trashed = 1`,
      )
      .run(nextRev(), createdAt ?? null, id, userId).changes
    if (!back) return false
    rejoinSpaces(userId, id)
    return true
  })
}

// When the person last chose to keep it; null for never. Changes neither `rev`
// nor `updated_at`: no device shows it. False when there is no such live item.
export const setKept = (userId: string, id: string, at: string | null): boolean =>
  db().prepare('UPDATE items SET kept_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL').run(at, id, userId)
    .changes > 0

// `rev` breaks a tie: a pile let go together shares a moment.
export const listTrash = (userId: string): (ItemCard & { deletedAt: string })[] =>
  selectTrashed(userId, 'ORDER BY i.deleted_at DESC, i.rev DESC')

// Which of these are in the trash, in the order they were saved.
export const amongTrash = (userId: string, ids: string[]): string[] =>
  db()
    .prepare(
      `SELECT id FROM items WHERE user_id = ? AND trashed = 1 AND id IN (SELECT value FROM json_each(?))
         ORDER BY created_at, seq`,
    )
    .all(userId, JSON.stringify(ids))
    .map(r => String(r.id))

// Everybody's: this is for housekeeping, which no request asks for.
export const expiredTrash = (before: string): { userId: string; id: string }[] =>
  db()
    .prepare('SELECT user_id, id FROM items WHERE trashed = 1 AND deleted_at < ?')
    .all(before)
    .map(r => ({ userId: String(r.user_id), id: String(r.id) }))
