// Looking things up in the passages: by word, by plain text, by address.
import { cosine, packVector, unpackVector } from '../../data/embedding.ts'
import type { Term } from '../../find/words.ts'
import { canonicalUrl } from '../../links/canonical.ts'
import { db } from './open.ts'
import type { Passage } from './passages.ts'

// A term as the word index is asked for it. In quotes it is only ever text:
// unquoted, a search for "AND" or "*" was a broken query. `owner` narrows the
// index itself to one person; the queries below check the passage's own row too.
const match = (userId: string, { text, how }: Term): string =>
  `owner : "${userId}" AND text : "${text}"${how === 'start' ? '*' : ''}`

// With `kinds`, only the passages of live finds of those kinds (MCP's `kind:
// place`). In the query, not after it: what else an item says must not rank it.
const ofKinds = (kinds?: string[]): [string, string[]] =>
  kinds
    ? [
        'AND p.found_id IN (SELECT id FROM found WHERE removed_at IS NULL AND kind IN (SELECT value FROM json_each(?)))',
        [JSON.stringify(kinds)],
      ]
    : ['', []]

// The rows of `passages p` holding a term, and what to ask them with.
const holding = (userId: string, term: Term, kinds?: string[]): [string, string[]] => {
  const [only, of] = ofKinds(kinds)
  return term.how === 'anywhere'
    ? [`FROM passages p WHERE p.user_id = ? AND instr(p.text, ?) ${only}`, [userId, term.text, ...of]]
    : [
        `FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE p.user_id = ? AND passage_words MATCH ? ${only}`,
        [userId, match(userId, term), ...of],
      ]
}

// The items holding a term in any of their passages. With `among`, only those of
// these: plain text has to be read to be searched, so the fewer the better.
export function itemsWith(userId: string, term: Term, among?: Set<string>, kinds?: string[]): Set<string> {
  const [from, args] = holding(userId, term, kinds)
  const few = among && term.how === 'anywhere'
  const rows = db()
    .prepare(`SELECT DISTINCT p.item_id ${from} ${few ? 'AND p.item_id IN (SELECT value FROM json_each(?))' : ''}`)
    .all(...args, ...(few ? [JSON.stringify([...among])] : []))
  const found = rows.map(r => String(r.item_id))
  return new Set(among ? found.filter(id => among.has(id)) : found)
}

// The passages of these items that hold a term.
export function passagesWith(
  userId: string,
  term: Term,
  itemIds: string[],
  kinds?: string[],
): { id: number; itemId: string; pos: number; kind: Passage['kind'] }[] {
  const [from, args] = holding(userId, term, kinds)
  return db()
    .prepare(`SELECT p.id, p.item_id, p.pos, p.kind ${from} AND p.item_id IN (SELECT value FROM json_each(?))`)
    .all(...args, JSON.stringify(itemIds))
    .map(r => ({
      id: Number(r.id),
      itemId: String(r.item_id),
      pos: Number(r.pos),
      kind: r.kind as Passage['kind'],
    }))
}

// What each of these items is called: its title and its tags.
export const namesOf = (userId: string, itemIds: string[]): Map<string, string> =>
  new Map(
    db()
      .prepare(
        `SELECT id, title || ' ' || COALESCE((SELECT group_concat(tag, ' ') FROM item_tags WHERE item_id = items.id), '') AS names
           FROM items WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
      )
      .all(userId, JSON.stringify(itemIds))
      .map(r => [String(r.id), String(r.names)]),
  )

// These items, the last added first.
export const newestFirst = (userId: string, itemIds: string[]): string[] =>
  db()
    .prepare('SELECT id FROM items WHERE user_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY seq DESC')
    .all(userId, JSON.stringify(itemIds))
    .map(r => String(r.id))

// The passages closest to a question in meaning, closest first with how close
// (`score`), none under the floor. Only vectors from `model`: two models place
// the same words differently, and compared across them it is noise that looks
// like an answer.
//
// `byItem`: only the closest passage of each item, and none of `except`'s. A
// long article is dozens of paragraphs about as close as each other, so taken
// passage by passage five of them fill the whole limit, and the board's
// "Similar in meaning" shows five items where 24 qualify; the items already
// shown for their words use up the rest. `within`: only passages of those
// items, for the same reason: filtered after the limit, a small space in a big
// library showed none of its own. `kinds`: only found passages of those kinds,
// as for words (ofKinds).
export function similarPassages(
  userId: string,
  model: string,
  vector: number[],
  {
    floor,
    limit,
    within,
    byItem,
    kinds,
  }: { floor: number; limit: number; within?: Set<string>; byItem?: { except: Set<string> }; kinds?: string[] },
): (Stored & { id: number; score: number })[] {
  const packed = packVector(vector)
  if (!packed) return []
  const question = unpackVector(packed)
  // By passage, or by item: one entry an item, so no more than the library has.
  const near = new Map<number | string, { id: number; score: number }>()
  // One at a time, and let go at once. Compared inside SQLite or read all
  // together, 39,000 vectors left up to 200 MB behind them. About 2 ms for each
  // thousand; sqlite-vec takes a quarter of that, and is a native file for every
  // platform. Not worth it while a model takes seconds to answer.
  const [only, of] = ofKinds(kinds)
  for (const r of db()
    .prepare(
      `SELECT v.passage_id, v.v, p.item_id FROM vectors v JOIN passages p ON p.id = v.passage_id WHERE v.user_id = ? AND v.model = ? ${only}`,
    )
    .iterate(userId, model, ...of)) {
    const score = r.v instanceof Uint8Array ? cosine(unpackVector(r.v), question) : 0
    const id = Number(r.passage_id)
    const itemId = String(r.item_id)
    if (score < floor || byItem?.except.has(itemId) || (within && !within.has(itemId))) continue
    const key = byItem ? itemId : id
    if (score > (near.get(key)?.score ?? -1)) near.set(key, { id, score })
  }
  const best = [...near.values()].sort((a, b) => b.score - a.score).slice(0, limit)
  const read = readPassages(
    userId,
    best.map(b => b.id),
  )
  return best.flatMap(({ id, score }) => {
    const passage = read.get(id)
    return passage ? [{ ...passage, id, score }] : []
  })
}

type Stored = Pick<Passage, 'kind' | 'text'> & {
  itemId: string
  pos: number
  at: number | null
  page: number | null
  foundId: number | null
}

export const readPassages = (userId: string, ids: number[]): Map<number, Stored> =>
  new Map(
    db()
      .prepare(
        'SELECT id, item_id, kind, pos, text, page, at, found_id FROM passages WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))',
      )
      .all(userId, JSON.stringify(ids))
      .map(r => [
        Number(r.id),
        {
          itemId: String(r.item_id),
          kind: r.kind as Passage['kind'],
          pos: Number(r.pos),
          text: String(r.text),
          at: r.at === null ? null : Number(r.at),
          page: r.page === null ? null : Number(r.page),
          // The find a passage tells of, for a found passage: what the card
          // opens highlighted, and what MCP lists.
          foundId: r.found_id === null ? null : Number(r.found_id),
        },
      ]),
  )

// Every item saved for a link, whatever form the link arrives in.
export const itemsAtLink = (userId: string, url: string): Set<string> =>
  new Set(
    db()
      .prepare('SELECT id FROM items WHERE user_id = ? AND canonical_url = ? AND deleted_at IS NULL')
      .all(userId, canonicalUrl(url))
      .map(r => String(r.id)),
  )
