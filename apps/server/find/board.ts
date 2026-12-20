// What the board shows for some words.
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
  // Plain text last, when the words before it have left fewer items to read.
  const terms = boardTerms(text).sort((a, b) => Number(a.how === 'anywhere') - Number(b.how === 'anywhere'))
  let found: Set<string> | undefined
  for (const term of terms) if (!found || found.size) found = itemsWith(userId, term, found)
  return found ?? new Set()
}
