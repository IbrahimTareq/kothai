// What Ask finds for a question, by words and by meaning. Vectors here have two
// numbers, at a chosen angle from the question's, so how close a passage is can
// be read off the test. The cut-off itself is measured (find/ask.ts); these pin
// what it does.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { reciprocalRankFusion, searchAsk } from '../../../apps/server/find/ask.ts'
import { askTerms } from '../../../apps/server/find/words.ts'
import { addItem, patchItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { saveVector, withoutVector } from '../../../apps/server/core/db/passages.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import type { Saved } from '../../helpers/library.ts'

beforeEach(fresh)

const MODEL = 'm'
const QUESTION = [1, 0]
const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity ** 2)]
// An item whose every passage is this close to the question.
function near(similarity: number, item: Saved = {}) {
  const saved = save(item)
  for (const p of withoutVector(saved.id, MODEL)) saveVector(p, MODEL, at(similarity))
  return saved
}
const byWords = (q: string) => searchAsk(u, q, null)
const byBoth = (q: string) => searchAsk(u, q, { model: MODEL, vector: QUESTION })
const ids = (found: { item: { id: string } }[]) => found.map(f => f.item.id)
const texts = (found: { passages: { text: string }[] }[]) => found.flatMap(f => f.passages.map(p => p.text))

// ---- words ------------------------------------------------------------------

test('finds by any of the words, whatever case or script they are in', () => {
  save({ id: 'a', title: 'Sourdough starter guide, baking bread at home' })
  save({ id: 'b', title: 'React hooks useEffect cleanup' })
  save({ id: 'c', title: 'ঢাকার সেরা বিরিয়ানি' })
  save({ id: 'd', title: '東京のおすすめレストラン' })
  for (const [q, id] of [
    ['bread baking tips', 'a'],
    ['useeffect', 'b'],
    ['কোথায় বিরিয়ানি খাব', 'c'],
    ['東京でいいレストランは？', 'd'],
  ])
    assert.deepEqual(ids(byWords(q)), [id], q)
})

test('ranks by the share of the question’s words held, across all of an item, newest first on a tie', () => {
  save({ id: 'both', title: 'Bread', note: 'for the travel bag' })
  save({ id: 'older', title: 'Bread' })
  save({ id: 'newer', title: 'Travel' })
  const found = byWords('bread travel')
  assert.deepEqual(ids(found), ['both', 'newer', 'older'])
  assert.ok(found[0].score > found[1].score)
})

test('an empty question, and one about nothing here, find nothing', () => {
  save({ title: 'Sourdough' })
  for (const q of ['', '???', 'quantum chromodynamics']) assert.deepEqual(byWords(q), [], q)
})

test('answers with ten items at most, and an explicit tie still fills it', () => {
  for (let i = 0; i < 25; i++) near(0.7, { title: `pasta ${i}` })
  assert.equal(byWords('pasta').length, 10)
  assert.equal(byBoth('pasta').length, 10)
})

// Scoring is "fraction of query terms present", which treats every term as
// equally informative. So an unanswerable question once came back with a full
// page of confident-looking noise matched on the word "the". Measured on the
// live library before this: "the" appeared in 71% of notes and "and" in 79%,
// while every genuinely discriminating term sat below 1%.
test("common words are dropped, so a question's scaffolding cannot match the whole library", () => {
  save({ id: 'fox', title: 'The quick brown fox and the dog' })
  assert.deepEqual(byWords('what did I save about the and'), [])
  assert.deepEqual(ids(byWords('brown fox')), ['fox'])
})

test('a term present in most of the library is dropped whatever language it is in', () => {
  save({ id: 'one', title: 'الصور ramadan' })
  for (let i = 0; i < 19; i++) save({ title: `الصور ${i}` })
  assert.deepEqual(ids(byWords('الصور ramadan')), ['one'])
})

test('a term that is merely common IN THIS LIBRARY still counts when nothing else does', () => {
  // Unlike a stopword, it is what was asked about: dropping every term of a
  // question about the library's main subject would make it unanswerable.
  for (let i = 0; i < 30; i++) save({ title: `pasta ${i}` })
  assert.equal(byWords('pasta').length, 10)
})

test('terms match at a word start, so a rare word cannot hide inside a longer one', () => {
  save({ id: 'long', title: 'underground wonderful thunder' })
  save({ id: 'plural', title: 'game controllers' })
  // "derg" inside "underground" was how an out-of-library question kept
  // finding matches for its most discriminating word.
  assert.deepEqual(byWords('derg'), [])
  assert.deepEqual(ids(byWords('controller')), ['plural'])
})

test('a long question must hit at least two terms; a short one still needs only one', () => {
  save({ id: 'screen', title: 'lattice screen in a living room' })
  save({ title: 'unrelated' })
  // Five content terms, one incidental match: a coincidence, not an answer.
  assert.deepEqual(byWords('quantum chromodynamics lattice gauge theory'), [])
  // Two asked for together would be a phrase search nobody wanted.
  assert.deepEqual(ids(byWords('lattice pattern')), ['screen'])
})

test('askTerms keeps what is being asked about, once each, and not a whole pasted page', () => {
  const words = (q: string) => askTerms(q).map(t => t.text)
  assert.deepEqual(words('the and of what'), [])
  assert.deepEqual(words('What did I save about Pasta, pasta?'), ['pasta'])
  assert.deepEqual(words('猫の写真'), ['猫', '写真'])
  assert.equal(askTerms(Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ')).length, 32)
})

// The question before it comes along, so "what else did they make?" has a
// subject. A long one once used up all the room and pushed the question out.
test('the words of the question itself are the last to be dropped', () => {
  save({ id: 'flights', title: 'Cheap flights to Lisbon' })
  const before = Array.from({ length: 60 }, (_, i) => `holiday${i}`).join(' ')
  assert.deepEqual(ids(byWords(`${before}\nand Lisbon flights?`)), ['flights'])
  assert.deepEqual(
    askTerms(`lisbon ${before} lisbon`)
      .map(t => t.text)
      .at(-1),
    'lisbon',
  )
})

// Text has to be read to be searched for these, once for each.
test('a long question in a script without spaces looks for a few telling words', () => {
  assert.deepEqual(
    askTerms('東京から京都まで').map(t => t.text),
    ['東京', '京都'],
  )
  assert.equal(askTerms('東京京都大阪奈良神戸福岡札幌仙台名古屋横浜'.split('').join('の')).length, 8)
})

// ---- meaning ------------------------------------------------------------------
// The cut-off is what lets Ask answer "nothing is saved on this". Comparing
// always returns the closest however far they are, so a question the library has
// nothing on used to fill the prompt with ten unrelated items, and the model
// dutifully described them.

test('passages below the cut-off are dropped, so a question about nothing here finds nothing', () => {
  for (const s of [0.43, 0.39, 0.36, 0.33]) near(s, { title: 'unrelated' })
  assert.deepEqual(byBoth('quantum chromodynamics lattice gauge'), [])
})

test('passages above it are found without sharing a word, closest first', () => {
  near(0.3, { id: 'far', title: 'a' })
  near(0.55, { id: 'closest', title: 'b' })
  near(0.47, { id: 'close', title: 'c' })
  assert.deepEqual(ids(byBoth('dinner ideas')), ['closest', 'close'])
})

test('a word match still surfaces an item the cut-off dropped', () => {
  // The point of merging. A rare literal word is exactly what meaning loses.
  near(0.9, { id: 'vibe', title: 'irrelevant' })
  near(0.2, { id: 'literal', title: 'a recipe by Ottolenghi' })
  assert.deepEqual(ids(byBoth('Ottolenghi')).sort(), ['literal', 'vibe'])
})

test('an item both find rises above those only one does, from deeper than the final ten', () => {
  // 25 equally close: by meaning alone the word match is as good as any other.
  save({ title: 'x' })
  for (let i = 0; i < 25; i++) near(0.7, { id: `n${i}`, title: i === 12 ? 'ottolenghi special' : `note ${i}` })
  const found = ids(byBoth('ottolenghi'))
  assert.equal(found.length, 10)
  assert.equal(found[0], 'n12')
})

test('one just outside the ten of both sides is still the strongest of all', () => {
  // Twelve by meaning only, twelve by words only, and one that is both, last
  // in each: 25th of 25 to neither side's first ten.
  near(0.5, { id: 'both', title: 'ottolenghi' })
  for (let i = 0; i < 12; i++) near(0.9, { title: 'by meaning' })
  for (let i = 0; i < 12; i++) save({ title: `ottolenghi ${i}` })
  assert.equal(ids(byBoth('ottolenghi'))[0], 'both')
})

test('vectors of another model, another size or another person are never compared', () => {
  const other = save({ title: 'from another model' })
  for (const p of withoutVector(other.id, 'old')) saveVector(p, 'old', at(0.9))
  const wide = save({ title: 'made when the model answered with more numbers' })
  for (const p of withoutVector(wide.id, MODEL)) saveVector(p, MODEL, [1, 0, 0])
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', 'x')")
  addItem('other', { id: 'theirs', type: 'link', url: 'https://x.example', title: 'theirs' })
  writeWords('other', 'theirs')
  for (const p of withoutVector('theirs', MODEL)) saveVector(p, MODEL, at(0.9))
  assert.deepEqual(byBoth('theirs'), [])
})

// ---- what the model is given ----------------------------------------------------

const sentence = (i: number) => `Sentence number ${i} is about something dull and long enough to take up room. `
const ARTICLE = Array.from({ length: 100 }, (_, i) => sentence(i)).join('')

test('a question about the end of a long article is given the end of it', () => {
  save({ id: 'long', title: 'Long read', content: `${ARTICLE}In the end the prize went to Ouagadougou.` })
  const [found] = byWords('who won the prize, Ouagadougou?')
  assert.equal(found.item.id, 'long')
  assert.match(found.passages[0].text, /the prize went to Ouagadougou\.$/)
  assert.equal(found.passages[0].kind, 'body')
})

test('three passages of one item at most, the best ones, in the order they are read', () => {
  save({ id: 'long', title: 'Dull sentence', content: `${ARTICLE}Only here: a zebra in a sentence.` })
  const [{ passages }] = byWords('zebra sentence')
  assert.equal(passages.length, 3)
  assert.match(passages[2].text, /zebra/)
})

// A label or an edit writes the card and the note again, after the article.
test('on a tie the card and the person’s note come before the article', () => {
  const { id } = save({ title: 'Baking', content: ARTICLE.replaceAll('dull', 'sourdough') })
  patchItem(u, id, { title: 'Sourdough', note: 'my sourdough: use the blue jar' })
  writeWords(u, id)
  assert.deepEqual(
    byWords('sourdough')[0].passages.map(p => p.kind),
    ['card', 'note', 'body'],
  )
})

test('12,000 characters at most, and every item that is a source has something to show for it', () => {
  for (let i = 0; i < 12; i++) save({ title: `Zebra ${i}`, note: `zebra ${'🦓 '.repeat(1300)}` })
  const found = byWords('zebra')
  const all = texts(found)
  assert.ok(all.join('').length <= 12_000)
  assert.ok(all.join('').length > 10_000, 'and the room there is gets used')
  assert.ok(found.every(f => f.passages.length))
  // Half an emoji is not valid text, and one once took a whole answer down with
  // "formatPrompt: Invalid input format".
  for (const t of all) assert.equal(Buffer.from(t).toString(), t)
})

test('long items do not crowd out the rest: each further passage waits its turn', () => {
  for (let i = 0; i < 10; i++) save({ title: `Article ${i}`, content: ARTICLE.replaceAll('dull', 'zebra') })
  const found = byWords('zebra')
  assert.deepEqual(
    found.map(f => f.passages.length),
    [3, 2, 2, 2, 1, 1],
  )
})

// ---- merging by rank --------------------------------------------------------------
// The property worth protecting is that merging uses only ORDER. The two sides
// score on scales that cannot be compared, so a raw score leaking into the
// ranking would resurface the next time the embedding model changes.

const fused = (...lists: string[][]) => reciprocalRankFusion(lists)

test('one that both lists rank well beats one only a single list ranks first', () => {
  assert.equal([...fused(['a', 'b', 'c'], ['d', 'b', 'e']).keys()][0], 'b')
})

test('one that only one list found still surfaces, and an empty list changes nothing', () => {
  assert.deepEqual([...fused(['a'], ['z']).keys()].sort(), ['a', 'z'])
  assert.deepEqual([...fused([], ['x', 'y', 'z']).keys()], ['x', 'y', 'z'])
  assert.deepEqual([...fused().keys()], [])
})

test('the score is the sum of 1 over 60 plus the rank', () => {
  const out = fused(['a', 'b'], ['a'])
  assert.ok(Math.abs((out.get('a') ?? 0) - 2 / 61) < 1e-12)
  assert.ok(Math.abs((out.get('b') ?? 0) - 1 / 62) < 1e-12)
})
