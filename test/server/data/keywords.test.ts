// Which items share the most of a question's words: the rules Ask finds by
// until search moves onto the word index. What of an item is searched is
// understand/passages.ts's business, and tested there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keywordSearch, queryTerms } from '../../../apps/server/data/keywords.ts'

const DOCS = [
  { id: 'a', text: 'Sourdough starter guide baking bread at home baking bread' },
  { id: 'b', text: 'React hooks useEffect cleanup patterns react' },
  { id: 'c', text: 'Trip to Kyoto travel notes temples and food travel japan' },
]
const docs = (...texts: string[]) => texts.map((text, i) => ({ id: `n${i}`, text }))

test('finds by any of the words, whatever case they are in', () => {
  assert.equal(keywordSearch('bread baking', DOCS)[0].id, 'a')
  assert.equal(keywordSearch('useeffect', DOCS)[0].id, 'b')
  assert.equal(keywordSearch('kyoto temples', DOCS)[0].id, 'c')
})

test('ranks by the share of the question’s words present, ties in the order given', () => {
  const out = keywordSearch('bread travel', DOCS)
  assert.deepEqual(
    out.map(r => r.id),
    ['a', 'c'],
  )
  assert.equal(out[0].score, out[1].score)
})

test('an empty question, and one about nothing here, find nothing', () => {
  assert.deepEqual(keywordSearch('', DOCS), [])
  assert.deepEqual(keywordSearch('quantum chromodynamics', DOCS), [])
})

test('answers at most k', () => {
  assert.equal(keywordSearch('bread baking kyoto travel', DOCS, 1).length, 1)
  assert.equal(keywordSearch('bread baking kyoto travel', DOCS).length, 2)
})

// ---- query term selection ------------------------------------------------
// Scoring is "fraction of query terms present", which treats every term as
// equally informative. So an unanswerable question once came back with a full page of confident-looking noise
// matched on the word "the". Measured on the live library before this:
// "the" appeared in 71% of notes and "and" in 79%, while every genuinely
// discriminating term sat below 1%.

test("stopwords are dropped, so a question's scaffolding cannot match the whole library", () => {
  const notes = docs('The quick brown fox and the dog')
  // Every term here is scaffolding: nothing is actually being asked about.
  assert.deepEqual(keywordSearch('what did I save about the and', notes), [])
  // The same note is still found by its content words.
  assert.equal(keywordSearch('brown fox', notes)[0].id, 'n0')
})

test('a term present in most of the library is dropped whatever language it is in', () => {
  // No stopword list can cover every language the captions are in, so the
  // frequency cutoff is what actually generalises.
  const notes = docs('الصور ramadan', ...Array.from({ length: 19 }, (_, i) => `الصور ${i}`))
  assert.equal(keywordSearch('الصور ramadan', notes)[0].id, 'n0')
  // 'الصور' is in 100% of them, so only 'ramadan' does any work.
  assert.equal(keywordSearch('الصور ramadan', notes).length, 1)
})

test('terms match at a word start, so a rare query word cannot hide inside a longer one', () => {
  const notes = docs('underground wonderful thunder')
  // "derg" inside "underground" was how an out-of-library question kept
  // finding matches for its most discriminating word.
  assert.deepEqual(keywordSearch('derg', notes), [])
  // Stem and plural matches, which make this retriever useful, still work.
  const plural = docs('game controllers')
  assert.equal(keywordSearch('controller', plural)[0].id, 'n0')
})

test('a long query must hit at least two terms; a short one still needs only one', () => {
  const notes = docs('lattice screen in a living room', 'unrelated')
  // Five content terms, one incidental match — a coincidence, not an answer.
  assert.deepEqual(keywordSearch('quantum chromodynamics lattice gauge theory', notes), [])
  // Two terms asked as a conjunction would be a phrase search nobody wanted.
  assert.equal(keywordSearch('lattice pattern', notes)[0].id, 'n0')
  assert.equal(keywordSearch('lattice', notes)[0].id, 'n0')
})

test('queryTerms keeps content words and drops a query that has none', () => {
  // A query made entirely of stopwords is asking about nothing; best-effort
  // noise is a worse answer than no answer.
  assert.deepEqual(queryTerms('the and of what'), [])
  assert.deepEqual(queryTerms('brown butter'), ['brown', 'butter'])
  assert.deepEqual(queryTerms('what did I save about pasta'), ['pasta'])
  assert.deepEqual(queryTerms(''), [])
})

test('a term that is merely common IN THIS LIBRARY still counts when nothing else does', () => {
  // Unlike a stopword, it is genuinely what was asked about — dropping every
  // term of a question about the library's dominant subject would make that
  // question unanswerable.
  const allPasta = docs(...Array.from({ length: 30 }, (_, i) => `pasta ${i}`))
  assert.equal(keywordSearch('pasta', allPasta, 6).length, 6)
})
