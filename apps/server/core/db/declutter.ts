// Which saves are old enough to offer for letting go, and when a person last
// opened one.
import { db, transaction } from './open.ts'

// Saved over six months ago, not opened for as long nor kept for a year, and
// with no sign that it matters: words of the person's own, wherever they are
// kept ('typed' is a note from 1.4), a highlight, or a place in a space filled
// by hand. A space with a tag rule, or that Kothai adds to, is no such sign: it
// collects by itself, and one broad rule would hide most of a backlog. Sorting a
// library into spaces would have hidden all of it. A deleted space has no entries left.
//
// The spaces are NOT IN, read once: nothing indexes their entries by item, and
// asked for each save apart they were most of 100 ms on 2,000 items.
//
// 'floor': six months before 31 August is otherwise 3 March, and a save from
// the days between would be old too soon.
const OLD = `i.user_id = :user AND i.deleted_at IS NULL
  AND i.created_at < strftime('%Y-%m-%dT%H:%M:%fZ', :now, '-6 months', 'floor')
  AND (i.kept_at IS NULL OR i.kept_at < strftime('%Y-%m-%dT%H:%M:%fZ', :now, '-1 year', 'floor'))
  AND i.note = '' AND i.type <> 'note'
  AND NOT EXISTS (SELECT 1 FROM contents WHERE item_id = i.id AND source = 'typed')
  AND NOT EXISTS (SELECT 1 FROM annotations WHERE item_id = i.id)
  AND i.id NOT IN (SELECT e.item_id FROM space_items e JOIN spaces s ON s.id = e.space_id
    WHERE s.user_id = :user AND e.state = 'in' AND s.rule_tags = '[]' AND s.auto = 0)`

// Oldest first. With `dealt`, which of those ids may still be let go: the same
// question but for being opened, since a person opens a card from the pile to
// decide about it.
export const oldItems = (
  userId: string,
  now: number,
  { dealt }: { dealt?: string[] } = {},
): { id: string; category: string }[] =>
  db()
    .prepare(
      `SELECT i.id, i.category FROM items i WHERE ${OLD} AND ${
        dealt
          ? 'i.id IN (SELECT value FROM json_each(:dealt))'
          : "(i.opened_at IS NULL OR i.opened_at < strftime('%Y-%m-%dT%H:%M:%fZ', :now, '-6 months', 'floor'))"
      } ORDER BY i.created_at, i.seq`,
    )
    .all({ user: userId, now: new Date(now).toISOString(), ...(dealt && { dealt: JSON.stringify(dealt) }) })
    .map(r => ({ id: String(r.id), category: String(r.category) }))

// Changes neither `rev` nor `updated_at`: the item itself did not change, and
// every other device would fetch it again. False when there is no such live item.
//
// One brought back this week (shown.ts) also notes that it was opened: whether
// that row is worth its place is judged by it, and `opened_at` here holds only
// the last time.
export function markOpened(userId: string, id: string, now = Date.now()): boolean {
  const at = new Date(now).toISOString()
  return transaction(() => {
    db()
      .prepare(
        `UPDATE shown SET opened_at = ?1 WHERE user_id = ?2 AND item_id = ?3 AND opened_at IS NULL
           AND shown_at > strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '-7 days')`,
      )
      .run(at, userId, id)
    return (
      db()
        .prepare('UPDATE items SET opened_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .run(at, id, userId).changes > 0
    )
  })
}
