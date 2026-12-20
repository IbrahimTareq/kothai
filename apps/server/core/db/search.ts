// Looking things up in the passages: by word, by plain text, by address.
import type { Term } from '../../find/words.ts'
import { canonicalUrl } from '../../links/canonical.ts'
import { db } from './open.ts'

// A term as the word index is asked for it. In quotes it is only ever text:
// unquoted, a search for "AND" or "*" was a broken query. `owner` narrows the
// index itself to one person; the queries below check the passage's own row too.
const match = (userId: string, { text, how }: Term): string =>
  `owner : "${userId}" AND text : "${text}"${how === 'start' ? '*' : ''}`

// The items holding a term in any of their passages.
export function itemsWith(userId: string, term: Term): Set<string> {
  const rows =
    term.how === 'anywhere'
      ? db()
          .prepare('SELECT DISTINCT item_id FROM passages WHERE user_id = ? AND instr(text, ?)')
          .all(userId, term.text)
      : db()
          .prepare(
            `SELECT DISTINCT p.item_id FROM passage_words w JOIN passages p ON p.id = w.rowid
               WHERE passage_words MATCH ? AND p.user_id = ?`,
          )
          .all(match(userId, term), userId)
  return new Set(rows.map(r => String(r.item_id)))
}

// Every item saved for a link, whatever form the link arrives in.
export const itemsAtLink = (userId: string, url: string): Set<string> =>
  new Set(
    db()
      .prepare('SELECT id FROM items WHERE user_id = ? AND canonical_url = ? AND deleted_at IS NULL')
      .all(userId, canonicalUrl(url))
      .map(r => String(r.id)),
  )
