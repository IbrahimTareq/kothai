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
import {
  itemsAtLink,
  itemsWith,
  namesOf,
  newestFirst,
  passagesWith,
  readPassages,
  similarPassages,
} from '../core/db/search.ts'
import { KIND_WORDS, askTerms, boardTerms, holds } from './words.ts'
import type { Term } from './words.ts'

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

const PER_ITEM = 3
// The board's "Similar in meaning", below what matches the words.
const SIMILAR = 24

// How much deeper than the final ten each side is asked to go. Merging can only
// reorder what it is given, so taking exactly ten from each would let an item
// both ranked eleventh, a strong candidate, be thrown away before it was seen.
// Times the top asked for: at a fixed 30, MCP's twenty would be cut from a
// depth meant for ten.
const DEPTH_PER_TOP = 3

// How far each side looks, and with `within`, at which items only; with
// `kinds`, at the found passages of those kinds only.
interface Reach {
  depth: number
  within?: Set<string>
  kinds?: string[]
  perItem: number
}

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
  within,
  top,
  perItem = PER_ITEM,
}: {
  userId: string
  text: string
  question?: string
  meaning: QueryMeaning | null
  kinds?: string[] // kinds of find (place, recipe…), for MCP
  // The items a search may find: what the board's filters leave (its meaning
  // side only: its words are filtered by the board), or MCP's item kind and
  // `since`. Narrowed before ranking, so a match outside cannot take a place.
  within?: Set<string>
  perItem?: number // passages of each; more for a question about one save (find/ask.ts)
  // `top`: how many items Ask and MCP are given. The board takes all it finds.
} & ({ use: 'board'; top?: never } | { use: Exclude<Use, 'board'>; top: number })): Hit[] {
  if (use === 'board') return onBoard(userId, text, meaning, within)
  // A kind of find searches only `found` passages of that kind (spec §7). They
  // are the candidates on both sides, before ranking as with `within`: filtered
  // after the top ten, finds outside it were lost.
  const reach = { depth: top * DEPTH_PER_TOP, within, kinds, perItem }
  return asked(userId, text, question, meaning && byMeaning(userId, meaning, reach), reach, top)
}

// Every item holding every word, unranked: the board shows them newest first.
// Then, apart, the closest of the rest in meaning, each by its best passage.
function onBoard(userId: string, text: string, meaning: QueryMeaning | null, within?: Set<string>): Hit[] {
  const words = boardWords(userId, text)
  const similar = meaning
    ? similarPassages(userId, meaning.model, meaning.vector, {
        floor: meaning.floor,
        limit: SIMILAR,
        within,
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

function asked(
  userId: string,
  text: string,
  question: string,
  near: Map<string, Near> | null,
  reach: Reach,
  top: number,
): Hit[] {
  const meaning: Side = new Map(
    [...(near ?? [])].slice(0, reach.depth).map(([itemId, ps]) => [itemId, ps.map(p => p.id)]),
  )
  // On a question the library has no answer to, meaning finds nothing over the
  // floor, and any item that shares one word would be the whole answer: a reel
  // saying "revolution", to a question about the 1974 Ethiopian one. So with
  // nothing by meaning, an item has to hold every telling word of the
  // question (decision 7 of docs/superpowers/specs/2026-12-23-phase-3-search-design.md). Of the
  // question only: the turn before it helps find and rank, but required, a
  // follow-up ("and hotels?" after "lisbon flights") would need all of both.
  //
  // Not when meaning could not be asked at all (no embedding key, or the library
  // still being indexed): that says nothing about the library, and the rule left
  // Ask finding 4 of the 80 answers in the test set, where words alone, ranked by
  // how much each tells, find 50. What it costs is that a question about nothing
  // here now reaches the model with items that share a word.
  const words = near
    ? byWords(userId, text, meaning.size === 0 ? question : null, reach)
    : byWordsAlone(userId, text, question, reach)
  const sides = [words, meaning]
  const items = [...reciprocalRankFusion(sides.map(s => [...s.keys()]))].slice(0, top)
  const chosen = items.map(([itemId, score]) => ({
    itemId,
    score,
    ids: [...reciprocalRankFusion(sides.map(s => s.get(itemId) ?? [])).keys()].slice(0, reach.perItem),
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

type Found = { term: Term; items: Set<string> }
type Place = { words: number; worth: number }

// The words of a question worth going by, each with the items that hold it.
function tellingTerms(userId: string, text: string, kinds?: string[]): Found[] {
  const all = askTerms(text).map(term => ({ term, items: itemsWith(userId, term, undefined, kinds) }))
  const total = countItems(userId)
  const telling = all.filter(t => total < MIN_LIBRARY_FOR_SHARE || t.items.size <= total * MAX_TERM_SHARE)
  // Falls back to all of them: unlike a word of the language, one that is merely
  // common in this library is still what was asked about.
  return telling.length ? telling : all
}

// Up to three terms one is enough, beyond that two: see byWords.
const enoughOf = (terms: Found[]): number => Math.min(2, Math.ceil(terms.length / 3))

// The rarer a word is in the library, the more it says about which item is meant.
const rarity = (total: number, { items }: Found): number => Math.log(1 + total / items.size)

// How many of the words each of these items holds in one place, and what they are
// worth by rarity, at its best. A place is a paragraph, with the item's
// card and the person's own words about it, which say what the paragraph is about.
//
// Not over the whole item. An article of a hundred paragraphs holds a few words of
// nearly any question somewhere, and counted so, five of them took 185 of the 400
// top places in the test set, above the save that said it in one sentence. In one
// place, and by rarity, words put 50 of its 80 answers in their top five, not 39
// (2026-12-25).
function inOnePlace(userId: string, ids: string[], terms: Found[], kinds?: string[]): Map<string, Place> {
  const total = countItems(userId)
  const about = new Map<string, Set<Found>>()
  const paragraphs = new Map<string, Map<number, Set<Found>>>()
  for (const found of terms)
    for (const { id, itemId, kind } of passagesWith(userId, found.term, ids, kinds)) {
      if (kind === 'body') {
        const own = paragraphs.get(itemId) ?? new Map<number, Set<Found>>()
        paragraphs.set(itemId, own.set(id, (own.get(id) ?? new Set()).add(found)))
      } else about.set(itemId, (about.get(itemId) ?? new Set()).add(found))
    }
  const place = (held: Set<Found>): Place => ({
    words: held.size,
    worth: [...held].reduce((sum, t) => sum + rarity(total, t), 0),
  })
  return new Map(
    ids.map(id => {
      const said = about.get(id) ?? new Set<Found>()
      const places = [...(paragraphs.get(id)?.values() ?? [])].map(p => place(new Set([...said, ...p])))
      return [id, places.reduce((best, p) => (p.worth > best.worth ? p : best), place(said))]
    }),
  )
}

// By the words an item holds in one place, the rarer the more. With `required`,
// only the items that also hold every telling word of it, in any of their passages.
function byWords(userId: string, text: string, required: string | null, reach: Reach): Side {
  const terms = tellingTerms(userId, text, reach.kinds)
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
  const enough = musts.length ? 1 : enoughOf(terms)
  const most = [...held].filter(([id, n]) => n >= enough && musts.every(t => t.items.has(id))).map(([id]) => id)
  const places = [...inOnePlace(userId, most, terms, reach.kinds)].filter(([, p]) => p.words >= enough)
  return ranked(userId, new Map(places.map(([id, p]) => [id, p.worth])), terms, reach)
}

// With no meaning beside them, words are all there is to rank by, so how much
// each one tells counts: the rarer the more, and half as much again when it is
// in the item's title or tags. Counted alike, "makkah" was 59 items on a tie.
// Beside meaning only rarity counts (byWords): the title has not been measured there.
function byWordsAlone(userId: string, text: string, question: string, reach: Reach): Side {
  const all = tellingTerms(userId, text, reach.kinds)
  const topics = all.filter(t => !KIND_WORDS.has(t.term.text))
  const terms = topics.length ? topics : all
  // A follow-up is enough on its own words, as in byWords.
  const own = askTerms(question).map(t => t.text)
  const asked = terms.filter(t => own.includes(t.term.text))
  const passes = (id: string, of: Found[]) => of.length > 0 && of.filter(t => t.items.has(id)).length >= enoughOf(of)
  const ids = [...new Set(terms.flatMap(t => [...t.items]))].filter(id => passes(id, asked) || passes(id, terms))

  const total = countItems(userId)
  const names = namesOf(userId, ids)
  // A kind word only settles a tie.
  const tells = (t: Found) => (terms.includes(t) ? rarity(total, t) : 0.01)
  const worth = (id: string) =>
    all
      .filter(t => t.items.has(id))
      .reduce((sum, t) => sum + tells(t) * (holds(names.get(id) ?? '', t.term) ? 1.5 : 1), 0)
  return ranked(userId, new Map(ids.map(id => [id, worth(id)])), terms, reach)
}

// Items by what each is worth, newest first on a tie, with their passages that
// hold the terms.
function ranked(userId: string, worth: Map<string, number>, terms: Found[], { depth, within, kinds }: Reach): Side {
  const best = newestFirst(
    userId,
    [...worth.keys()].filter(id => !within || within.has(id)),
  )
    .sort((a, b) => (worth.get(b) ?? 0) - (worth.get(a) ?? 0))
    .slice(0, depth)

  // Only now their passages. Read for every item a word is in, a question about
  // a common one took 100 MB.
  const hits = new Map<number, { itemId: string; pos: number; n: number }>()
  for (const { term } of terms)
    for (const { id, ...p } of passagesWith(userId, term, best, kinds))
      hits.set(id, { ...p, n: (hits.get(id)?.n ?? 0) + 1 })
  const side: Side = new Map(best.map(id => [id, []]))
  // On a tie, as an item is read: the card and the person's own note come first.
  for (const [id, { itemId }] of [...hits].sort(([, a], [, b]) => b.n - a.n || a.pos - b.pos))
    side.get(itemId)?.push(id)
  return side
}

// Item → its passages over the floor, both closest first.
function byMeaning(
  userId: string,
  { model, vector, floor }: QueryMeaning,
  { depth, within, kinds, perItem }: Reach,
): Map<string, Near> {
  const found = new Map<string, Near>()
  for (const p of similarPassages(userId, model, vector, { floor, limit: depth * perItem, within, kinds }))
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
