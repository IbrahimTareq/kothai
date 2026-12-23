// What Ask puts in front of the answer model: the passages that fit a question
// best, by its words and by its meaning.
//
// The two fail in opposite directions. Meaning misses a rare literal word (a
// product name, a handle, a place), because 768 numbers of "general vibe" keep
// no room for it. Words miss every paraphrase, which is most of how people
// actually ask ("that pasta thing", against a caption that never says pasta).
// Together, one strong signal is enough for an item to surface, and one that
// both agree on rises to the top.
import { clip } from '../ai/prompts.ts'
import { countItems, getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Passage } from '../core/db/passages.ts'
import { itemsWith, newestFirst, passagesWith, readPassages, similarPassages } from '../core/db/search.ts'
import { askTerms } from './words.ts'

export interface Found {
  item: Item
  score: number
  passages: Passage[]
}

// How many items an answer can draw on.
const TOP_K = 10
const PER_ITEM = 3
// Sized against a local model's 8192-token context: about 3k tokens, which
// leaves the instructions, the conversation, the question and the answer room.
const CONTEXT_CHARS = 12_000
// Less than this of a passage is a scrap, not evidence.
const SCRAP = 200

// How much deeper than the final ten each side is asked to go. Merging can only
// reorder what it is given, so taking exactly ten from each would let an item
// both ranked eleventh, a strong candidate, be thrown away before it was seen.
const DEPTH = TOP_K * 3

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
const FLOOR = 0.44

// A term present in more than this share of the library carries no information
// about which item the asker wants, whatever language it is in. Measured on the
// live library: "the" 71%, "and" 79%, while every genuinely discriminating term
// sat below 1%. There is a lot of room between those, so the exact cut-off is
// not delicate.
const MAX_TERM_SHARE = 0.25
// ...but a share is meaningless on a handful of items, where one match is
// already 25% of everything. Below this the list of common words (words.ts)
// does the work on its own.
const MIN_LIBRARY_FOR_SHARE = 20

type Side = Map<string, number[]> // item → its passages, both best first

// By the share of the question's words an item holds, in any of its passages.
function byWords(userId: string, question: string): Side {
  const all = askTerms(question).map(term => ({ term, items: itemsWith(userId, term) }))
  const total = countItems(userId)
  const telling = all.filter(t => total < MIN_LIBRARY_FOR_SHARE || t.items.size <= total * MAX_TERM_SHARE)
  // Falls back to all of them: unlike a word of the language, one that is merely
  // common in this library is still what was asked about.
  const terms = telling.length ? telling : all
  const held = new Map<string, number>()
  for (const { items } of terms) for (const id of items) held.set(id, (held.get(id) ?? 0) + 1)

  // One term out of five matching is not evidence: it is the coincidence any
  // sufficiently long query is guaranteed to produce somewhere in a library
  // this size, and it would be the ENTIRE context the answer model sees. So a
  // long query has to hit at least two of its terms.
  //
  // Short queries keep the single-hit bar, because for them a conjunction is a
  // completely different (and far stricter) question: "skincare routine" asked
  // for two hits means an item must contain BOTH words, which is a phrase
  // search nobody asked for. The ratio below lands on 1 up to three terms and 2
  // beyond, which is where the two failure modes trade off.
  const enough = Math.min(2, Math.ceil(terms.length / 3))
  const most = [...held].filter(([, n]) => n >= enough)
  const best = newestFirst(
    userId,
    most.map(([id]) => id),
  )
    .sort((a, b) => (held.get(b) ?? 0) - (held.get(a) ?? 0))
    .slice(0, DEPTH)

  // Only now their passages. Read for every item a word is in, a question about
  // a common one took 100 MB.
  const hits = new Map<number, { itemId: string; pos: number; n: number }>()
  for (const { term } of terms)
    for (const { id, ...p } of passagesWith(userId, term, best)) hits.set(id, { ...p, n: (hits.get(id)?.n ?? 0) + 1 })
  const side: Side = new Map(best.map(id => [id, []]))
  // On a tie, as an item is read: the card and the person's own note come first.
  for (const [id, { itemId }] of [...hits].sort(([, a], [, b]) => b.n - a.n || a.pos - b.pos))
    side.get(itemId)?.push(id)
  return side
}

function byMeaning(userId: string, model: string, vector: number[]): Side {
  const found: Side = new Map()
  for (const { id, itemId } of similarPassages(userId, model, vector, { floor: FLOOR, limit: DEPTH * PER_ITEM }))
    found.set(itemId, [...(found.get(itemId) ?? []), id])
  return new Map([...found].slice(0, DEPTH))
}

// Several ranked lists → one, best first, with its score.
//
// Ranks rather than a weighted blend of scores, because the two scores are not
// comparable and never will be: closeness in meaning lives in a narrow band
// around 0.3-0.8 and the other is "fraction of query terms present". Any
// weighting of those two numbers is a magic constant that has to be re-tuned
// whenever the embedding model changes. This throws the magnitudes away and
// keeps only the ORDER each side put things in, which is the part that
// transfers.
//
// 60 is the constant from the original reciprocal-rank-fusion paper and the
// value every implementation has used since. It damps the difference between the
// top few ranks so that an item ranked 1st by one side and unranked by the other
// does not automatically beat one ranked 3rd by both.
const RRF_K = 60
export function reciprocalRankFusion<T>(lists: T[][]): Map<T, number> {
  const score = new Map<T, number>()
  for (const list of lists) for (const [i, x] of list.entries()) score.set(x, (score.get(x) ?? 0) + 1 / (RRF_K + i + 1))
  return new Map([...score].sort((a, b) => b[1] - a[1]))
}

// `meaning` is the question as a vector, and the model the library's vectors
// must be from; null finds by words alone.
export function searchAsk(
  userId: string,
  question: string,
  meaning: { model: string; vector: number[] } | null,
): Found[] {
  const sides = [byWords(userId, question), ...(meaning ? [byMeaning(userId, meaning.model, meaning.vector)] : [])]
  const items = [...reciprocalRankFusion(sides.map(s => [...s.keys()]))].slice(0, TOP_K)
  // Best first, but an item's second and third passages each wait three places.
  // Strictly item by item, four long articles used up all the room and the other
  // six were never mentioned; strictly in turn, the best of them got one passage.
  const queue = items
    .flatMap(([itemId], rank) =>
      [...reciprocalRankFusion(sides.map(s => s.get(itemId) ?? [])).keys()]
        .slice(0, PER_ITEM)
        .map((id, n) => ({ id, itemId, turn: rank + n * 3 })),
    )
    .sort((a, b) => a.turn - b.turn)

  const read = readPassages(
    userId,
    queue.map(q => q.id),
  )
  const chosen = new Map<string, (Pick<Passage, 'kind' | 'text'> & { pos: number })[]>()
  let room = CONTEXT_CHARS
  for (const { id, itemId } of queue) {
    const passage = read.get(id)
    if (!passage) continue
    if (passage.text.length > room && room < SCRAP) break
    const text = clip(passage.text, room)
    room -= text.length
    chosen.set(itemId, [...(chosen.get(itemId) ?? []), { ...passage, text }])
  }
  // Only what the model is shown. An item left out of the prompt but still
  // numbered and shown as a card is invisible to the one writing about it.
  return items.flatMap(([id, score]) => {
    const item = getItem(userId, id)
    const passages = chosen.get(id)
    if (!item || !passages) return []
    return [{ item, score, passages: passages.sort((a, b) => a.pos - b.pos).map(({ kind, text }) => ({ kind, text })) }]
  })
}
