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

// How close in meaning a passage has to be to count at all.
//
// Comparing always returns the closest, however far they are, so a question the
// library has nothing on ("what is the capital of Mongolia") used to fill the
// answer prompt with ten unrelated reels, and the model dutifully talked about
// them instead of saying nothing is saved on this. A floor is what lets such a
// question reach the prompt with an empty context, which the system prompt
// already knows how to handle.
//
// 0.44 is measured, not guessed. Against the live library (1,686 notes,
// EmbeddingGemma 300M Q8, query/document task prefixes) over eight in-library
// and eight out-of-library questions phrased the way a person actually types
// them — "what did I save about X?", not a bare "X":
//
//   in-library      best match  0.464 – 0.748     tenth  0.419 – 0.547
//   out-of-library  best match  0.324 – 0.439     tenth  0.300 – 0.404
//
// At 0.44 every in-library question keeps at least 7 notes (median 15) and
// every out-of-library question keeps none.
//
// The scaffolding matters and is why this number is not 0.40: measured against
// bare topic phrases the out-of-library band topped out at 0.389, but "what did
// I save about..." pulls a query toward the generic short-caption notes the
// library is full of, lifting the whole out-of-library band by about 0.05.
// Calibrating on bare topics and shipping that number let six unrelated notes
// into a question about the Derg.
//
// The margin above the out-of-library band is thin (0.439 vs 0.44), and that is
// the deliberate direction to err in. Too low and some noise reaches the prompt,
// where the empty-context instruction and the words' own filtering still produce
// the right answer, as observed. Too high and a real question loses the evidence
// that would have answered it, which nothing downstream can recover.
//
// Model-specific by construction: a different embedding model is a different
// scale. And measured on whole items, before they were cut into passages, so it
// is due to be measured again.
//
// The search is given it with each question's vector (routes/ask.ts).
export const FLOOR = 0.44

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
