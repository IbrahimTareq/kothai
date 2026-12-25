// What a search finds, for the board and for Ask, by words and by meaning,
// against a real library. Vectors here have two numbers, at a chosen angle from
// the question's, so how close a passage is can be read off the test. The
// cut-off itself is measured (find/floor.ts, which the caller passes);
// these pin what it does.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { askTerms, boardTerms } from '../../../apps/server/find/words.ts'
import { reciprocalRankFusion, search } from '../../../apps/server/find/search.ts'
import type { QueryMeaning } from '../../../apps/server/find/search.ts'
import { addItem, deleteItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { saveVector, withoutVector } from '../../../apps/server/core/db/passages.ts'
import { replaceFound } from '../../../apps/server/core/db/found.ts'
import type { NewFound } from '../../../apps/server/core/db/found.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import type { Saved } from '../../helpers/library.ts'

beforeEach(fresh)

const MODEL = 'm'
const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity ** 2)]
const meaning = (floor = 0.44): QueryMeaning => ({ model: MODEL, vector: [1, 0], floor })
// An item whose every passage is this close to the question.
function near(similarity: number, item: Saved = {}) {
  const saved = save(item)
  for (const p of withoutVector(saved.id, MODEL)) saveVector(p, MODEL, at(similarity))
  return saved
}
const ids = (hits: { itemId: string }[]) => hits.map(h => h.itemId)

// ---- the board ----------------------------------------------------------------

const onBoard = (q: string, userId = u) => search({ userId, text: q, use: 'board', meaning: meaning() })
// What the board lists as matching: everything but what meaning alone found.
const exact = (userId: string, q: string) => ids(onBoard(q, userId).filter(h => h.how !== 'meaning')).sort()
const find = (q: string) => exact(u, q)
const finds = (q: string, ...want: string[]) => assert.deepEqual(find(q), want, q)

test('every word has to be there, in any order, and the last one as it is typed', () => {
  save({ id: 'lisbon', title: 'Cheap flights to Lisbon' })
  save({ id: 'porto', title: 'Cheap flights to Porto' })
  finds('lisbon flights', 'lisbon')
  finds('flights lisb', 'lisbon')
  finds('LISB', 'lisbon')
  finds('lisb flights')
  finds('flights', 'lisbon', 'porto')
  finds('lisbon trains')
})

test('a word is found wherever it is in the item', () => {
  const article = `${'Nothing to see here. '.repeat(390)}It ends in Ouagadougou.`
  save({
    id: 'a',
    url: 'https://www.example.org/x',
    title: 'Harbour lights',
    summary: 'A guide to lanterns',
    siteText: 'At dusk',
    account: 'nightwalker',
    tags: ['wheel throwing'],
    note: 'present for mum',
    imageText: 'a red lighthouse',
    content: article,
  })
  save({ id: 'b', title: 'Something else' })
  for (const q of [
    'harbour',
    'lanterns',
    'dusk',
    'nightwalker',
    'wheel thr',
    'mum',
    'lighthouse',
    'Ouagadougou',
    'example.org',
    // One word from each of three passages.
    'harbour mum ouagadougou',
  ])
    finds(q, 'a')
})

test('words are told apart in every script, with or without accents', () => {
  save({ id: 'kolo', title: 'কলো' })
  save({ id: 'kola', title: 'কলা' })
  save({ id: 'cafe', title: 'Café Müller' })
  save({ id: 'arabic', title: 'الصور القديمة' })
  finds('কলো', 'kolo')
  finds('কলা', 'kola')
  finds('cafe muller', 'cafe')
  finds('café', 'cafe')
  finds('الصور', 'arabic')
  // As Russian is usually typed, and Greek without its accents.
  save({ id: 'ru', title: 'Ёлка зелёная' })
  save({ id: 'el', title: 'Καλημέρα' })
  finds('елка зеленая', 'ru')
  finds('καλημερα', 'el')
})

test('a Bengali letter typed as one character finds it written as two', () => {
  save({ id: 'a', title: 'সম\u09df' })
  save({ id: 'b', title: 'সম\u09af\u09bc' })
  finds('সম\u09df', 'a', 'b')
  finds('সম\u09af\u09bc', 'a', 'b')
})

test('scripts written without spaces are matched as plain text', () => {
  save({ id: 'ja', title: '東京旅行の計画' })
  save({ id: 'zh', title: '使用React开发' })
  save({ id: 'th', title: 'ร้านอาหารในกรุงเทพ' })
  finds('旅行', 'ja')
  finds('東京 計画', 'ja')
  finds('京都')
  finds('React', 'zh')
  finds('使用React', 'zh')
  finds('กรุงเทพ', 'th')
})

test('the middle of a word is not matched', () => {
  save({ id: 'fb', title: 'Facebook' })
  save({ id: 'shelf', title: 'A bookshelf' })
  finds('book', 'shelf')
  finds('book shelf')
})

test('a pasted link finds that item, whatever came along on the end of it', () => {
  save({ id: 'a', url: 'https://example.com/a/b' })
  save({ id: 'reel', url: 'https://www.instagram.com/reel/AbC123/' })
  save({ id: 'b', url: 'https://example.com/a' })
  finds('https://www.example.com/a/b/?utm_source=x&fbclid=1', 'a')
  finds('https://instagram.com/p/AbC123/?igsh=zzz', 'reel')
  finds('https://elsewhere.example/nothing')
})

test('what is typed is text to look for, never part of the query', () => {
  save({ id: 'a', title: 'plain AND simple' })
  save({ id: 'party', title: 'party 🎉 time' })
  for (const q of ['"', '*', '""', 'NEAR(', 'owner:', '(', '^', '-', '\\', "'; DROP TABLE items; --", '%', '\0'])
    assert.deepEqual(find(q), [], JSON.stringify(q))
  finds('plain" AND "simple', 'a')
  finds('-simple', 'a')
  finds('text:simple')
  finds('🎉', 'party')
  finds('🦄')
})

// The mark that asks for a colour emoji counts as part of a word to Unicode, so
// captions that open with one ("☀️Good morning") hid their first word.
test('an emoji does not hide the word after it, and is told from other emoji', () => {
  save({ id: 'sun', title: '☀️Good morning Lisbon' })
  save({ id: 'heart', title: 'with ❤️ from me' })
  finds('good morning', 'sun')
  finds('☀️good', 'sun')
  finds('❤️', 'heart')
  finds('❤', 'heart')
})

// Each word is a question to the database, and nothing else is answered
// meanwhile: a pasted article once held the server up for eleven seconds.
test('a whole page pasted into the search looks for its longest words', () => {
  assert.equal(boardTerms(Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ')).length, 12)
  assert.deepEqual(boardTerms('so so so so'), [
    { text: 'so', how: 'word' },
    { text: 'so', how: 'start' },
  ])
  const page = 'An old tale about the harbour lights of Ouagadougou, where nobody has ever once seen a ship come in. '
  save({ id: 'page', title: 'x', content: page.repeat(3) })
  save({ id: 'other', title: 'harbour lights' })
  finds(page.repeat(2), 'page')
})

test('nothing of another person’s, and nothing deleted', () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', 'x')")
  addItem('other', { id: 'theirs', type: 'link', url: 'https://x.example/zebra', title: 'zebra 東京' })
  writeWords('other', 'theirs')
  deleteItem(u, save({ title: 'zebra 東京' }).id)
  for (const q of ['zebra', '東京', 'https://x.example/zebra']) finds(q)
  assert.deepEqual(exact('other', 'zebra'), ['theirs'])
  finds(u.slice(0, 8))
})

test('boardTerms: the last word may go on, the others may not', () => {
  assert.deepEqual(boardTerms('Cheap flights'), [
    { text: 'Cheap', how: 'word' },
    { text: 'flights', how: 'start' },
  ])
  assert.deepEqual(boardTerms('東京 hotel'), [
    { text: '東京', how: 'anywhere' },
    { text: 'hotel', how: 'start' },
  ])
  assert.deepEqual(boardTerms(' 🎉 '), [{ text: '🎉', how: 'anywhere' }])
  assert.deepEqual(boardTerms('  '), [])
})

test('board finds by every word and ignores meaning-only hits in its exact set', () => {
  near(0.9, { id: 'lisbon', title: 'Cheap flights to Lisbon' })
  near(0.9, { id: 'porto', title: 'Weekend in Porto' })
  const hits = onBoard('lisbon flights')
  finds('lisbon flights', 'lisbon')
  assert.deepEqual(
    hits.find(h => h.itemId === 'lisbon'),
    { itemId: 'lisbon', how: 'words', score: 0, passages: [] },
  )
  assert.equal(hits.find(h => h.itemId === 'porto')?.how, 'meaning')
})

test('board meaning hits exclude items already found by words, and stop at 24', () => {
  for (let i = 0; i < 30; i++) near(0.5 + i / 100, { id: `n${i}`, title: i % 6 ? `note ${i}` : `pasta ${i}` })
  const hits = onBoard('pasta')
  assert.deepEqual(find('pasta'), ['n0', 'n12', 'n18', 'n24', 'n6'])
  const similar = hits.filter(h => h.how === 'meaning')
  assert.equal(similar.length, 24)
  assert.ok(similar.every(h => h.passages.length === 1))
  assert.ok(
    similar.every(h => Number(h.itemId.slice(1)) % 6),
    'none of the word matches',
  )
  assert.deepEqual(
    similar.map(h => h.score),
    similar.map(h => h.score).toSorted((a, b) => b - a),
    'best first',
  )
  assert.equal(similar[0].itemId, 'n29')
})

test('a long item found by meaning alone is listed once', () => {
  const article = Array.from({ length: 1000 }, (_, i) => `Sentence ${i} about nothing much.`).join(' ')
  near(0.9, { id: 'long', title: 'A long read', content: article })
  assert.deepEqual(ids(onBoard('zebra')), ['long'])
})

test('board meaning hits fill to 24 past long items and items found by words', () => {
  const article = Array.from({ length: 1000 }, (_, i) => `Sentence ${i} about nothing much.`).join(' ')
  for (let i = 0; i < 5; i++) near(0.9, { id: `long${i}`, title: `pasta ${i}`, content: article })
  assert.ok(withoutVector('long0', 'none').length >= 30, 'each long item has 30 passages or more')
  for (let i = 0; i < 24; i++) near(0.6, { id: `o${i}`, title: `other ${i}` })
  const similar = onBoard('pasta').filter(h => h.how === 'meaning')
  assert.deepEqual(ids(similar).sort(), Array.from({ length: 24 }, (_, i) => `o${i}`).sort())
})

// ---- one telling word, or all of them -------------------------------------------
// Decision 7: on a question the library has no answer to, meaning finds nothing,
// and the one word that happens to match ("revolution") would be the whole answer.

const byWords = (q: string) => search({ userId: u, text: q, use: 'ask', meaning: null, top: 10 })
// A follow-up is searched for with the turn before it in front
// (ai/prompts.ts's retrievalQuery), and with nothing by meaning.
const followUp = (before: string, question: string) =>
  search({ userId: u, text: `${before}\n${question}`, question, use: 'ask', meaning: meaning(), top: 10 })
const byBoth = (q: string) => search({ userId: u, text: q, use: 'ask', meaning: meaning(), top: 10 })
// The rule that holds beside a meaning hit: a far-off item found by meaning
// alone, and left out of what is checked.
const aside = () => near(0.9, { id: 'aside', title: 'elsewhere' })
const beside = (q: string) => byBoth(q).filter(h => h.itemId !== 'aside')

test('a meaning hit under the floor is dropped', () => {
  near(0.55, { id: 'under', title: 'a' })
  near(0.65, { id: 'over', title: 'b' })
  const ask = search({ userId: u, text: 'dinner ideas', use: 'ask', meaning: meaning(0.6), top: 10 })
  const board = search({ userId: u, text: 'dinner ideas', use: 'board', meaning: meaning(0.6) })
  assert.deepEqual(ids(ask), ['over'])
  assert.deepEqual(ids(board), ['over'])
})

const ETHIOPIA = 'what did I save about the 1974 Ethiopian revolution?'

test('with no meaning hits, a word-only item counts only if it holds every telling word', () => {
  save({ id: 'reel', title: 'revolution reel' })
  save({ id: 'notes', title: '1974 Ethiopian revolution notes' })
  near(0.2, { title: 'far away' })
  assert.deepEqual(ids(byBoth(ETHIOPIA)), ['notes'])
})

test('with meaning hits present, one telling word is enough as before', () => {
  aside()
  save({ id: 'reel', title: 'revolution reel' })
  save({ id: 'notes', title: '1974 Ethiopian revolution notes' })
  assert.deepEqual(ids(beside(ETHIOPIA)), ['notes', 'reel'])
})

test('a follow-up with nothing by meaning needs only its own words, not the turn before', () => {
  save({ id: 'hotels', title: 'Hotels in Lisbon' })
  save({ id: 'trains', title: 'Night trains to Porto' })
  assert.deepEqual(ids(followUp('lisbon flights', 'and hotels?')), ['hotels'])
  // Not even one of them: four words in all asked two of an item.
  save({ id: 'porto', title: 'Best hotels in Porto' })
  assert.deepEqual(ids(followUp('cheap lisbon flights', 'and hotels?')).sort(), ['hotels', 'porto'])
})

// ---- words alone ----------------------------------------------------------------
// With no embedding model, meaning is not asked at all, so its silence says
// nothing about the library. Every word was required here too, and Ask found 4 of
// the 80 answers in the test set, and one of 59 items for "videos about makkah".

test('with no meaning to search by, one telling word is enough, and more of them rank first', () => {
  save({ id: 'notes', title: '1974 Ethiopian revolution notes' })
  save({ id: 'reel', title: 'revolution reel' })
  assert.deepEqual(ids(byWords(ETHIOPIA)), ['notes', 'reel'])
})

test('by words alone, a word for the kind of item asked for is not what it is about', () => {
  save({ id: 'tawaf', type: 'video', title: 'Night tawaf in Makkah' })
  save({ id: 'cake', title: 'Cake videos' })
  save({ id: 'both', title: 'Makkah videos' })
  save({ id: 'clock', title: 'Makkah clock tower' })
  assert.deepEqual(ids(byWords('videos about makkah')), ['both', 'clock', 'tawaf'])
  assert.deepEqual(ids(byWords('videos')), ['both', 'cake'], 'unless it is all there is to go by')
})

test('by words alone, the rarer word of a question tells more', () => {
  save({ id: 'ouzo', title: 'Ouzo' })
  for (let i = 0; i < 12; i++) save({ title: `Bread ${i}` })
  assert.equal(ids(byWords('bread ouzo'))[0], 'ouzo')
})

test('by words alone, an item titled or tagged with a word comes before one that mentions it', () => {
  save({ id: 'titled', title: 'Café Müller' })
  save({ id: 'tagged', title: 'Lunch', tags: ['cafe'] })
  save({ id: 'mentions', title: 'Tuesday', note: 'near the cafe' })
  assert.deepEqual(ids(byWords('café')), ['tagged', 'titled', 'mentions'])
})

test('by words alone, a follow-up still finds by its own words', () => {
  save({ id: 'porto', title: 'Best hotels in Porto' })
  const before = 'cheap lisbon flights'
  const hits = search({
    userId: u,
    text: `${before}\nand hotels?`,
    question: 'and hotels?',
    use: 'ask',
    meaning: null,
    top: 10,
  })
  assert.deepEqual(ids(hits), ['porto'])
})

test('a question with no telling words finds nothing', () => {
  save({ title: 'の は が' })
  save({ title: 'what is it' })
  for (const q of ['の は が', 'what is it']) assert.deepEqual(byWords(q), [], q)
})

test('hits carry each passage’s at, page, kind and place in its item', () => {
  const content = `${Array.from({ length: 400 }, (_, i) => `Sentence ${i} is here.`).join(' ')} It ends with a zebra.`
  const { id } = near(0.9, { id: 'doc', title: 'A long read', content })
  db().prepare("UPDATE passages SET page = 2 WHERE item_id = ? AND kind = 'body'").run(id)
  const [hit] = byBoth('zebra')
  assert.equal(hit.how, 'both')
  const body = hit.passages.find(p => /zebra/.test(p.text))
  assert.ok(body)
  assert.equal(body.kind, 'body')
  assert.equal(body.page, 2)
  assert.equal(body.foundId, null)
  assert.equal(content.indexOf(body.text.slice(0, 60)), body.at)
  const [similar] = search({ userId: u, text: 'nothing like it', use: 'board', meaning: meaning() })
  assert.deepEqual(Object.keys(similar.passages[0]).sort(), ['at', 'foundId', 'id', 'kind', 'page', 'pos', 'text'])
})

// MCP asks for a kind of find (a place, a recipe). Only the found passages of
// that kind are searched, before ranking: an item that merely says "coffee"
// is not a place, nor is a recipe for it.
function withFinds(similarity: number, item: Saved, finds: Pick<NewFound, 'kind' | 'name'>[]) {
  const saved = save(item)
  const rows = replaceFound(
    u,
    saved.id,
    finds.map(f => ({ city: null, details: {}, seenIn: 'caption', frameAt: null, frameFile: null, ...f })),
  )
  writeWords(u, saved.id)
  for (const p of withoutVector(saved.id, MODEL)) saveVector(p, MODEL, at(similarity))
  return rows
}

test('a kind of find searches only live finds of that kind, by words and by meaning', () => {
  const [place] = withFinds(0.9, { id: 'trip', title: 'Shanghai trip' }, [{ kind: 'place', name: 'Pushing Coffee' }])
  near(0.95, { id: 'says', title: 'Coffee in Shanghai' })
  withFinds(0.95, { id: 'jelly', title: 'Dessert' }, [{ kind: 'recipe', name: 'Coffee jelly' }])
  const [gone] = withFinds(0.95, { id: 'gone', title: 'Old haunt' }, [{ kind: 'place', name: 'Seesaw Coffee' }])
  db().prepare('UPDATE found SET removed_at = ? WHERE id = ?').run(new Date().toISOString(), gone.id)
  writeWords(u, 'gone')
  for (const m of [meaning(), null]) {
    const hits = search({ userId: u, text: 'coffee', use: 'mcp', meaning: m, kinds: ['place'], top: 10 })
    assert.deepEqual(ids(hits), ['trip'])
    assert.deepEqual(
      hits[0].passages.map(p => [p.kind, p.foundId]),
      [['found', place.id]],
    )
  }
  assert.deepEqual(ids(search({ userId: u, text: 'coffee', use: 'mcp', meaning: null, kinds: ['recipe'], top: 10 })), [
    'jelly',
  ])
})

// MCP's item kinds (a video, a file) and `since` narrow what is searched, not
// what is left after the top is cut: filtered after it, one video among
// thirty newer links with the same words was never seen.
test('mcp searches only `within`, by words and by meaning, before the top is cut', () => {
  const video = near(0.5, { title: 'Lisbon by night', createdAt: '2020-01-01T00:00:00.000Z' })
  for (let i = 0; i < 30; i++) near(0.9, { title: `Lisbon flights ${i}` })
  const within = new Set([video.id])
  for (const m of [meaning(), null])
    assert.deepEqual(ids(search({ userId: u, text: 'lisbon', use: 'mcp', meaning: m, within, top: 10 })), [video.id])
})

test('mcp answers as many items as `top` asks, past the ten Ask takes', () => {
  for (let i = 0; i < 25; i++) near(0.9, { title: `Lisbon note ${i}` })
  assert.equal(byBoth('lisbon').length, 10)
  for (const m of [meaning(), null])
    assert.equal(search({ userId: u, text: 'lisbon', use: 'mcp', meaning: m, top: 20 }).length, 20)
})

// ---- words ------------------------------------------------------------------

test('finds by any of the words, whatever case or script they are in', () => {
  aside()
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
    assert.deepEqual(ids(beside(q)), [id], q)
})

test('ranks by the share of the question’s words held, across all of an item, newest first on a tie', () => {
  aside()
  save({ id: 'both', title: 'Bread', note: 'for the travel bag' })
  save({ id: 'older', title: 'Bread' })
  save({ id: 'newer', title: 'Travel' })
  const found = beside('bread travel')
  assert.deepEqual(ids(found), ['both', 'newer', 'older'])
  assert.ok(found[0].score > found[1].score)
})

// An article of a hundred paragraphs holds a few words of nearly any question
// somewhere. Counted over all of it, five of them took 185 of the 400 top places in
// the test set, above the reel that said it in one sentence.
const FILLER = 'Nothing to see here. '.repeat(120)

test('words spread over an article’s paragraphs do not outrank those one save holds together', () => {
  aside()
  save({ id: 'together', title: 'Mosque where children play' })
  save({ id: 'spread', title: 'A long read', content: ['mosque', 'children', 'play', 'carpet'].join(`. ${FILLER}`) })
  assert.deepEqual(ids(beside('children play mosque carpet')), ['together'])
})

test('a paragraph counts with its item’s title and note, which say what it is about', () => {
  aside()
  save({ id: 'part', title: 'Espresso' })
  save({ id: 'manual', title: 'Espresso', content: `${FILLER} The ratio is one to two.` })
  save({ id: 'newer', title: 'Espresso again' })
  assert.equal(ids(beside('espresso ratio'))[0], 'manual')
})

test('beside meaning too, the rarer word of a question tells more', () => {
  aside()
  save({ id: 'ouzo', title: 'Ouzo' })
  for (let i = 0; i < 12; i++) save({ title: `Bread ${i}` })
  assert.equal(ids(beside('bread ouzo'))[0], 'ouzo')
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
  aside()
  save({ id: 'screen', title: 'lattice screen in a living room' })
  save({ title: 'unrelated' })
  // Five content terms, one incidental match: a coincidence, not an answer.
  assert.deepEqual(beside('quantum chromodynamics lattice gauge theory'), [])
  // Two asked for together would be a phrase search nobody wanted.
  assert.deepEqual(ids(beside('lattice pattern')), ['screen'])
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
  assert.deepEqual(ids(followUp(before, 'and Lisbon flights?')), ['flights'])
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
