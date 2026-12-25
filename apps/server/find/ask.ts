// What Ask puts in front of the answer model: the passages a search found and
// the re-rank kept (rerank.ts), as many as there is room for, each under the
// number the answer cites it by.
import { clip, passageBody } from '../ai/prompts.ts'
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Hit, HitPassage } from './search.ts'

export interface Found {
  item: Item
  score: number
  passages: (HitPassage & { n: number })[]
}

// Sized against a local model's 8192-token context: about 3k tokens, which
// leaves the instructions, the conversation, the question and the answer room.
const CONTEXT_CHARS = 12_000
// Less than this of a passage is a scrap, not evidence.
const SCRAP = 200

// `hits`: rerank()'s, its items and each one's passages in the model's order
// (search's, if it fell back). The passages chosen are re-sorted by `pos`.
export function answerContext(userId: string, hits: Hit[]): Found[] {
  // A card that says nothing past its item's title and address is not shown to
  // the model, so it gets no room and no number: a number the model never saw
  // could still be opened from the sources, and no answer could cite it. A note or
  // highlight that only repeats the title keeps its number (passageBody).
  const found = hits.flatMap(({ itemId, score, passages }) => {
    const item = getItem(userId, itemId)
    return item ? [{ item, score, passages: passages.filter(p => passageBody(p, item)) }] : []
  })
  // Best first, but an item's second and third passages each wait three places.
  // Strictly item by item, four long articles used up all the room and the other
  // six were never mentioned; strictly in turn, the best of them got one passage.
  const queue = found
    .flatMap(({ item, passages }, rank) =>
      passages.map((passage, n) => ({ passage, itemId: item.id, turn: rank + n * 3 })),
    )
    .sort((a, b) => a.turn - b.turn)

  const chosen = new Map<string, HitPassage[]>()
  let room = CONTEXT_CHARS
  for (const { passage, itemId } of queue) {
    if (passage.text.length > room && room < SCRAP) break
    const text = clip(passage.text, room)
    room -= text.length
    chosen.set(itemId, [...(chosen.get(itemId) ?? []), { ...passage, text }])
  }
  // Only what the model is shown. An item left out of the prompt but still
  // numbered and shown as a card is invisible to the one writing about it. One
  // with nothing to say past its title is shown by its header alone: the title
  // is what was found ("and hotels?" finding "Hotels in Lisbon").
  const shown = found.flatMap(f => {
    const passages = chosen.get(f.item.id)
    if (passages) return [{ ...f, passages }]
    return f.passages.length ? [] : [f]
  })
  // Numbered in the order the prompt shows them: items best first, an item's
  // passages in the order they are read.
  let n = 0
  return shown.map(f => ({ ...f, passages: f.passages.sort((a, b) => a.pos - b.pos).map(p => ({ ...p, n: ++n })) }))
}
