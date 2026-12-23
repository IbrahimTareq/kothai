// One search for the board, Ask and MCP: the items that fit some words, by the
// words and by their meaning.
//
// The two fail in opposite directions. Meaning misses a rare literal word (a
// product name, a handle, a place), because 768 numbers of "general vibe" keep
// no room for it. Words miss every paraphrase, which is most of how people
// actually ask ("that pasta thing", against a caption that never says pasta).
// Together, one strong signal is enough for an item to surface, and one that
// both agree on rises to the top.
import { isLikelyUrl } from '../ai/normalise.ts'
import { countItems } from '../core/db/items.ts'
import type { Passage } from '../core/db/passages.ts'
import { itemsAtLink, itemsWith, newestFirst, passagesWith, readPassages, similarPassages } from '../core/db/search.ts'
import { askTerms, boardTerms } from './words.ts'

// The board filters what it shows; Ask and MCP ask a question.
export type Use = 'board' | 'ask' | 'mcp'
// The words as a vector, the model the library's vectors must be from, and how
// close a passage has to be to count at all.
export interface QueryMeaning {
  model: string
  vector: number[]
  floor: number
}
export interface HitPassage {
  id: number
  kind: Passage['kind']
  text: string
  pos: number // its place in the item, the order it is read in
  at: number | null
  page: number | null
  foundId: number | null
}
export interface Hit {
  itemId: string
  how: 'words' | 'meaning' | 'both'
  // For Ask and MCP, by rank (reciprocalRankFusion); for the board's meaning
  // hits, how close the best passage is.
  score: number
  passages: HitPassage[]
}

// How many items an answer can draw on.
const TOP_K = 10
const PER_ITEM = 3
// The board's "Similar in meaning", below what matches the words.
const SIMILAR = 24

// How much deeper than the final ten each side is asked to go. Merging can only
// reorder what it is given, so taking exactly ten from each would let an item
// both ranked eleventh, a strong candidate, be thrown away before it was seen.
const DEPTH = TOP_K * 3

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

// What the finds MCP asks for by kind are told as ("Place: Pushing Coffee — café").
const FINDS = ['Place:', 'Recipe:', 'Film:', 'Book:', 'Product:']

type Side = Map<string, number[]> // item → its passages, both best first
type Near = ReturnType<typeof similarPassages> // an item's passages over the floor, closest first

// `question`: the question alone, when `text` has the turn before it in front
// (ai/prompts.ts's retrievalQuery).
export function search({
  userId,
  text,
  question = text,
  use,
  meaning,
  kinds,
}: {
  userId: string
  text: string
  question?: string
  use: Use
  meaning: QueryMeaning | null
  kinds?: string[]
}): Hit[] {
  if (use === 'board') return onBoard(userId, text, meaning)
  const hits = asked(userId, text, question, meaning ? byMeaning(userId, meaning) : new Map())
  if (!kinds) return hits
  const wanted = FINDS.filter(f => kinds.includes(f.slice(0, -1).toLowerCase()))
  return hits.flatMap(hit => {
    const passages = hit.passages.filter(p => p.foundId !== null && wanted.some(f => p.text.startsWith(f)))
    return passages.length ? [{ ...hit, passages }] : []
  })
}

// Every item holding every word, unranked: the board shows them newest first.
// Then, apart, the closest of the rest in meaning, each by its best passage.
function onBoard(userId: string, text: string, meaning: QueryMeaning | null): Hit[] {
  const words = boardWords(userId, text)
  const similar = meaning
    ? similarPassages(userId, meaning.model, meaning.vector, {
        floor: meaning.floor,
        limit: SIMILAR,
        byItem: { except: words },
      })
    : []
  return [
    // No score: what matches the words is in or out, and ordered by the board.
    ...[...words].map(itemId => ({ itemId, how: 'words' as const, score: 0, passages: [] })),
    ...similar.map(best => ({
      itemId: best.itemId,
      how: 'meaning' as const,
      score: best.score,
      passages: [hitPassage(best)],
    })),
  ]
}

// The items that hold every word, in any of their passages and any order. A
// pasted link is the item saved for it, when there is one.
function boardWords(userId: string, text: string): Set<string> {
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

function asked(userId: string, text: string, question: string, near: Map<string, Near>): Hit[] {
  const meaning: Side = new Map([...near].slice(0, DEPTH).map(([itemId, ps]) => [itemId, ps.map(p => p.id)]))
  // On a question the library has no answer to, meaning finds nothing over the
  // floor, and any item that shares one word would be the whole answer: a reel
  // saying "revolution", to a question about the 1974 Ethiopian one. So with
  // nothing by meaning (or no key to find by it), an item has to hold every
  // telling word of the question (decision 7 of
  // docs/superpowers/specs/2026-12-23-phase-3-search-design.md). Of the
  // question only: the turn before it helps find and rank, but required, a
  // follow-up ("and hotels?" after "lisbon flights") would need all of both.
  const words = byWords(userId, text, meaning.size === 0 ? question : null)
  const sides = [words, meaning]
  const items = [...reciprocalRankFusion(sides.map(s => [...s.keys()]))].slice(0, TOP_K)
  const chosen = items.map(([itemId, score]) => ({
    itemId,
    score,
    ids: [...reciprocalRankFusion(sides.map(s => s.get(itemId) ?? [])).keys()].slice(0, PER_ITEM),
  }))
  const read = readPassages(
    userId,
    chosen.flatMap(c => c.ids),
  )
  return chosen.flatMap(({ itemId, score, ids }) => {
    const passages = ids.flatMap(id => {
      const passage = read.get(id)
      return passage ? [hitPassage({ ...passage, id })] : []
    })
    const how = !meaning.has(itemId) ? 'words' : words.has(itemId) ? 'both' : 'meaning'
    return passages.length ? [{ itemId, how, score, passages }] : []
  })
}

const hitPassage = ({ id, kind, text, pos, at, page, foundId }: HitPassage): HitPassage => ({
  id,
  kind,
  text,
  pos,
  at,
  page,
  foundId,
})

// By the share of the words an item holds, in any of its passages. With
// `required`, only the items that also hold every telling word of it.
function byWords(userId: string, text: string, required: string | null): Side {
  const all = askTerms(text).map(term => ({ term, items: itemsWith(userId, term) }))
  const total = countItems(userId)
  const telling = all.filter(t => total < MIN_LIBRARY_FOR_SHARE || t.items.size <= total * MAX_TERM_SHARE)
  // Falls back to all of them: unlike a word of the language, one that is merely
  // common in this library is still what was asked about.
  const terms = telling.length ? telling : all
  const held = new Map<string, number>()
  for (const { items } of terms) for (const id of items) held.set(id, (held.get(id) ?? 0) + 1)

  const own = required === null ? [] : askTerms(required).map(t => t.text)
  const musts = terms.filter(t => own.includes(t.term.text))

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
  //
  // Holding every word the question asks is enough. Counted over both turns,
  // "and hotels?" after "cheap lisbon flights" is four words, and two of them
  // would make an item hold one of the turn before as well.
  const enough = musts.length ? 1 : Math.min(2, Math.ceil(terms.length / 3))
  const most = [...held].filter(([id, n]) => n >= enough && musts.every(t => t.items.has(id)))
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

// Item → its passages over the floor, both closest first.
function byMeaning(userId: string, { model, vector, floor }: QueryMeaning): Map<string, Near> {
  const found = new Map<string, Near>()
  for (const p of similarPassages(userId, model, vector, { floor, limit: DEPTH * PER_ITEM }))
    found.set(p.itemId, [...(found.get(p.itemId) ?? []), p])
  return found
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
