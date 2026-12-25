// What the board asks of the whole library to show one page of it: just enough
// of every item to filter, count and order by, then the cards of the page.
// Building all 10,000 cards to show 120 took 90 ms and 300 MB.
import type { ItemType } from '@kothai/api'
import { selectCards } from './items.ts'
import type { ItemCard } from './items.ts'
import { db } from './open.ts'

export interface BoardRow {
  id: string
  type: ItemType
  url: string | null
  createdAt: string
  seq: number // the order things were added in, which breaks ties
  tags?: string[] // only when asked for
}

// In the board's order: newest first by the date an item carries, which is when
// it was first saved, and for an import comes from the export. Before this the
// board listed things as they were added, so the top of an imported library was
// its OLDEST items, each captioned "8 months ago". Ties keep the order they were
// added in (see listItems).
export function boardRows(userId: string, withTags = false): BoardRow[] {
  const rows = db()
    .prepare(
      `SELECT id, type, url, created_at AS createdAt, seq FROM items WHERE user_id = ? AND deleted_at IS NULL
         ORDER BY created_at DESC, seq DESC`,
    )
    .all(userId) as unknown as BoardRow[]
  if (!withTags) return rows
  const tags = new Map(rows.map(r => [r.id, [] as string[]]))
  for (const r of db().prepare('SELECT item_id, tag FROM item_tags WHERE user_id = ?').all(userId))
    tags.get(String(r.item_id))?.push(String(r.tag))
  return rows.map(r => ({ ...r, tags: tags.get(r.id) }))
}

// The cards for these ids, in the order given.
export function cardsFor(userId: string, ids: string[]): ItemCard[] {
  const cards = new Map(
    selectCards(userId, 'AND i.id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)).map(c => [c.id, c]),
  )
  return ids.map(id => cards.get(id)).filter(c => c !== undefined)
}

// How many items still have work on the way that a person is waiting to see:
// the count of `pending` cards (items.ts), polled while there are any.
export const countPending = (userId: string, except: string[] = []): number =>
  Number(
    db()
      .prepare(
        `SELECT count(DISTINCT item_id) AS n FROM jobs WHERE user_id = ? AND kind IN ('fetch', 'read', 'extract', 'label')
           AND attempts = 0 AND run_after = 0 AND item_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .get(userId, JSON.stringify(except))?.n,
  )
