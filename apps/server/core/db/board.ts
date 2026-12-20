// What the board asks of the whole library to show one page of it: just enough
// of every item to filter, count and order by, then the cards of the page.
// Building all 10,000 cards to show 120 took 90 ms and 300 MB.
import type { NoteType } from '../../types.ts'
import { selectCards } from './items.ts'
import type { ItemCard } from './items.ts'
import { db } from './open.ts'

export interface BoardRow {
  id: string
  type: NoteType
  url: string | null
  createdAt: string
}
// What a search looks through, in the board filter's terms (data/query.ts).
export interface SearchedRow extends BoardRow {
  content: string
  title: string
  siteTitle: string | null
  siteDesc: string | null
  tags: string[]
}

const PLAIN = 'i.id, i.type, i.url, i.created_at AS createdAt'
const TEXT = `${PLAIN}, i.title, i.site_title AS siteTitle, i.site_text AS siteDesc,
  coalesce((SELECT text FROM contents WHERE item_id = i.id AND source = 'typed'), i.url, '') AS content,
  (SELECT json_group_array(tag) FROM item_tags WHERE item_id = i.id) AS tags`

// In the board's order: newest first by the date an item carries, which is when
// it was first saved, and for an import comes from the export. Before this the
// board listed things as they were added, so the top of an imported library was
// its OLDEST items, each captioned "8 months ago". Ties keep the order they were
// added in (see listItems).
//
// With `matches`, only the rows it accepts. They are looked at one at a time and
// their text let go at once: read all together, the words of 10,000 items stayed
// in memory long after the search that wanted them.
export function boardRows(userId: string, matches?: (row: SearchedRow) => boolean): BoardRow[] {
  const query = db().prepare(
    `SELECT ${matches ? TEXT : PLAIN} FROM items i WHERE i.user_id = ? AND i.deleted_at IS NULL
       ORDER BY i.created_at DESC, i.seq DESC`,
  )
  if (!matches) return query.all(userId) as unknown as BoardRow[]
  const found: BoardRow[] = []
  for (const r of query.iterate(userId)) {
    const row = { ...r, tags: JSON.parse(String(r.tags)) } as unknown as SearchedRow
    if (matches(row)) found.push({ id: row.id, type: row.type, url: row.url, createdAt: row.createdAt })
  }
  return found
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
        `SELECT count(DISTINCT item_id) AS n FROM jobs WHERE user_id = ? AND kind IN ('fetch', 'describe', 'label')
           AND attempts = 0 AND run_after = 0 AND item_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .get(userId, JSON.stringify(except))?.n,
  )
