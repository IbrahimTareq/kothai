// Looking things up in the passages: by word, by plain text, by address.
import { packVector } from '../../data/embedding.ts'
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

// The items holding a term in any of their passages.
export function itemsWith(userId: string, term: Term): Set<string> {
  const [from, args] = holding(userId, term)
  const rows = db()
    .prepare(`SELECT DISTINCT p.item_id ${from}`)
    .all(...args)
  return new Set(rows.map(r => String(r.item_id)))
}

// The passages holding a term, and how recently their item was added.
export function passagesWith(userId: string, term: Term): { id: number; itemId: string; seq: number }[] {
  const [from, args] = holding(userId, term)
  return db()
    .prepare(`SELECT p.id, p.item_id, (SELECT seq FROM items WHERE id = p.item_id) AS seq ${from}`)
    .all(...args)
    .map(r => ({ id: Number(r.id), itemId: String(r.item_id), seq: Number(r.seq) }))
}

// The passages closest to a question in meaning, closest first, none under the
// floor. Only vectors from `model`: two models place the same words differently,
// and compared across them it is noise that looks like an answer.
export function similarPassages(
  userId: string,
  model: string,
  vector: number[],
  { floor, limit }: { floor: number; limit: number },
): { id: number; itemId: string }[] {
  const packed = packVector(vector)
  if (!packed) return []
  return db()
    .prepare(
      `SELECT p.id, p.item_id FROM (
         SELECT passage_id, similarity(v, ?) AS near FROM vectors WHERE user_id = ? AND model = ?
       ) JOIN passages p ON p.id = passage_id WHERE near >= ? ORDER BY near DESC, p.id LIMIT ?`,
    )
    .all(packed, userId, model, floor, limit)
    .map(r => ({ id: Number(r.id), itemId: String(r.item_id) }))
}

export const readPassages = (userId: string, ids: number[]): Map<number, Passage & { pos: number }> =>
  new Map(
    db()
      .prepare('SELECT id, kind, pos, text FROM passages WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))')
      .all(userId, JSON.stringify(ids))
      .map(r => [Number(r.id), { kind: r.kind as Passage['kind'], pos: Number(r.pos), text: String(r.text) }]),
  )

// Every item saved for a link, whatever form the link arrives in.
export const itemsAtLink = (userId: string, url: string): Set<string> =>
  new Set(
    db()
      .prepare('SELECT id FROM items WHERE user_id = ? AND canonical_url = ? AND deleted_at IS NULL')
      .all(userId, canonicalUrl(url))
      .map(r => String(r.id)),
  )
