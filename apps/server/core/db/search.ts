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

// The rows of `passages p` holding a term, and what to ask them with.
const holding = (userId: string, term: Term): [string, string[]] =>
  term.how === 'anywhere'
    ? ['FROM passages p WHERE p.user_id = ? AND instr(p.text, ?)', [userId, term.text]]
    : [
        'FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE p.user_id = ? AND passage_words MATCH ?',
        [userId, match(userId, term)],
      ]

// The items holding a term in any of their passages. With `among`, only those of
// these: plain text has to be read to be searched, so the fewer the better.
export function itemsWith(userId: string, term: Term, among?: Set<string>): Set<string> {
  const [from, args] = holding(userId, term)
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
): { id: number; itemId: string; pos: number }[] {
  const [from, args] = holding(userId, term)
  return db()
    .prepare(`SELECT p.id, p.item_id, p.pos ${from} AND p.item_id IN (SELECT value FROM json_each(?))`)
    .all(...args, JSON.stringify(itemIds))
    .map(r => ({ id: Number(r.id), itemId: String(r.item_id), pos: Number(r.pos) }))
}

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
export function similarPassages(
  userId: string,
  model: string,
  vector: number[],
  { floor, limit }: { floor: number; limit: number },
): (Stored & { id: number; score: number })[] {
  const packed = packVector(vector)
  if (!packed) return []
  const question = unpackVector(packed)
  const near: { id: number; score: number }[] = []
  // One at a time, and let go at once. Compared inside SQLite or read all
  // together, 39,000 vectors left up to 200 MB behind them. About 2 ms for each
  // thousand; sqlite-vec takes a quarter of that, and is a native file for every
  // platform. Not worth it while a model takes seconds to answer.
  for (const r of db()
    .prepare('SELECT passage_id, v FROM vectors WHERE user_id = ? AND model = ?')
    .iterate(userId, model)) {
    const score = r.v instanceof Uint8Array ? cosine(unpackVector(r.v), question) : 0
    if (score >= floor) near.push({ id: Number(r.passage_id), score })
  }
  const best = near.sort((a, b) => b.score - a.score).slice(0, limit)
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
        'SELECT id, item_id, kind, pos, text, page, at FROM passages WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))',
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
          // The find a passage tells of. Extraction adds passages.found_id;
          // until it lands no passage tells of one.
          foundId: null,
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
