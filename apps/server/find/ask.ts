// What Ask puts in front of the answer model: the passages a search found
// (search.ts), as many as there is room for.
import { clip } from '../ai/prompts.ts'
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Passage } from '../core/db/passages.ts'
import { readPassages } from '../core/db/search.ts'
import { search } from './search.ts'
import type { HitPassage, QueryMeaning } from './search.ts'

export interface Found {
  item: Item
  score: number
  passages: Passage[]
}

// Sized against a local model's 8192-token context: about 3k tokens, which
// leaves the instructions, the conversation, the question and the answer room.
const CONTEXT_CHARS = 12_000
// Less than this of a passage is a scrap, not evidence.
const SCRAP = 200

// `meaning` is the question as a vector; null finds by words alone. `question`:
// the question alone, when `text` has the turn before it in front.
export function searchAsk(userId: string, text: string, meaning: QueryMeaning | null, question = text): Found[] {
  const items = search({ userId, text, question, use: 'ask', meaning })
  // Best first, but an item's second and third passages each wait three places.
  // Strictly item by item, four long articles used up all the room and the other
  // six were never mentioned; strictly in turn, the best of them got one passage.
  const queue = items
    .flatMap(({ itemId, passages }, rank) => passages.map((passage, n) => ({ passage, itemId, turn: rank + n * 3 })))
    .sort((a, b) => a.turn - b.turn)

  const chosen = new Map<string, HitPassage[]>()
  let room = CONTEXT_CHARS
  for (const { passage, itemId } of queue) {
    if (passage.text.length > room && room < SCRAP) break
    const text = clip(passage.text, room)
    room -= text.length
    chosen.set(itemId, [...(chosen.get(itemId) ?? []), { ...passage, text }])
  }
  // Read for where each is in its item, the order the model is shown them in.
  const read = readPassages(
    userId,
    [...chosen.values()].flat().map(p => p.id),
  )
  const pos = (p: HitPassage) => read.get(p.id)?.pos ?? 0
  // Only what the model is shown. An item left out of the prompt but still
  // numbered and shown as a card is invisible to the one writing about it.
  return items.flatMap(({ itemId, score }) => {
    const item = getItem(userId, itemId)
    const passages = chosen.get(itemId)
    if (!item || !passages) return []
    return [
      { item, score, passages: passages.sort((a, b) => pos(a) - pos(b)).map(({ kind, text }) => ({ kind, text })) },
    ]
  })
}
