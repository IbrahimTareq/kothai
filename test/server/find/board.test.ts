// What a search of the board finds, against a real library.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { boardTerms } from '../../../apps/server/find/words.ts'
import { searchBoard } from '../../../apps/server/find/board.ts'
import { addItem, deleteItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { fresh, save, u } from '../../helpers/library.ts'

beforeEach(fresh)
const find = (q: string) => [...searchBoard(u, q)].sort()
const finds = (q: string, ...ids: string[]) => assert.deepEqual(find(q), ids, q)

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
  assert.deepEqual([...searchBoard('other', 'zebra')], ['theirs'])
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
