// The board's search rule lives on both sides: the server's over its index, and
// the client's over a card that was just saved, to decide whether it belongs in
// the search on screen. Given the same words, they have to agree.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesWords } from '../apps/web/domain/searchWords.ts'
import { search } from '../apps/server/find/search.ts'
import { fresh, save, u } from './helpers/library.ts'

const CARDS = [
  { id: 'flights', title: 'Cheap flights to Lisbon', summary: 'A fare alert', tags: ['travel', 'portugal'] },
  { id: 'site', title: 'x', siteTitle: 'Harbour lights', siteText: 'At dusk', url: 'https://www.example.org/x' },
  { id: 'note', title: 'A lamp', note: 'present for mum', account: 'nightwalker' },
  { id: 'fb', title: 'Facebook' },
  { id: 'kolo', title: 'কলো' },
  { id: 'kola', title: 'কলা সম\u09df' },
  { id: 'cafe', title: 'Café Müller' },
  { id: 'ja', title: '東京旅行' },
  { id: 'zh', title: '使用React开发' },
  { id: 'party', title: 'party 🎉' },
  { id: 'sun', title: '☀️Good morning' },
  { id: 'heart', title: 'with ❤️' },
  { id: 'ru', title: 'Ёлка, мой' },
  { id: 'el', title: 'Καλημέρα' },
]
const SEARCHES = [
  ...['lisbon flights', 'lisb', 'lisb flights', 'fare', 'portug', 'harbour dusk', 'example.org', 'mum', 'book'],
  ...['face', 'কলো', 'কলা', 'সম\u09af\u09bc', 'cafe', 'MÜLLER', 'cafe\u0301', '旅行', '京都', 'react', '使用react'],
  ...['good', '❤️', '☀️good', 'елка', 'мои', 'καλημερα'],
  ...['🎉', '"', '*', '-lamp', 'https://www.example.org/x', 'https://nowhere.example/', "don't"],
]

test('a card just saved is in or out of a search as the server would have it', () => {
  fresh()
  const cards = CARDS.map(c => save(c)).map(i => ({
    id: i.id,
    text: [i.title, i.summary, i.siteTitle, i.siteText, i.note, i.url, ...i.tags].filter(Boolean).join('\n'),
  }))
  for (const q of SEARCHES) {
    const server = new Set(search({ userId: u, text: q, use: 'board', meaning: null }).map(h => h.itemId))
    assert.deepEqual(
      cards.filter(c => matchesWords(c.text, q)).map(c => c.id),
      cards.filter(c => server.has(c.id)).map(c => c.id),
      q,
    )
  }
})
