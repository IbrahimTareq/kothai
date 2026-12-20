// The one search: what the board shows for some words.
import { isLikelyUrl } from '../ai/normalise.ts'
import { itemsAtLink, itemsWith } from '../core/db/search.ts'
import { boardTerms } from './words.ts'

// The items that hold every word, in any of their passages and any order. A
// pasted link is the item saved for it, when there is one.
export function searchBoard(userId: string, text: string): Set<string> {
  if (isLikelyUrl(text)) {
    const saved = itemsAtLink(userId, text.trim())
    if (saved.size) return saved
  }
  const [first, ...rest] = boardTerms(text)
  let found = first ? itemsWith(userId, first) : new Set<string>()
  for (const term of rest) {
    if (!found.size) break
    const having = itemsWith(userId, term)
    found = new Set([...found].filter(id => having.has(id)))
  }
  return found
}
