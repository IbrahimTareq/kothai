// mapItem is the one place a saved item becomes what a card renders, so a field
// the server sends for the card has to survive it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Item } from '@kothai/api'
import { mapItem } from '../../apps/web/data/api.ts'

const base: Item = {
  id: 'a',
  createdAt: '2026-01-01T00:00:00.000Z',
  type: 'link',
  category: '',
  title: 'example.com',
  summary: '',
  note: 'mine',
  tags: [],
  url: 'https://www.example.com/',
  account: null,
  siteTitle: 'A page',
  siteText: 'What it says of itself',
  siteName: null,
  thumb: null,
  thumbRatio: null,
  slides: [],
  file: null,
  pending: false,
  fetched: true,
}

// The server stores a thumbnail's width / height when it saves one (see
// apps/server/links/fetch.ts's saveThumb). Without it on the card, the image's box
// is zero-high until the file arrives, and every card grew and repacked the
// board as its picture loaded.
test('a thumbnail’s stored shape reaches the card', () => {
  assert.equal(mapItem({ ...base, thumb: '/api/v1/files/a', thumbRatio: 1.912 }).thumbRatio, 1.912)
})

test('the page’s words and the person’s own are kept apart', () => {
  const card = mapItem(base)
  assert.deepEqual(
    [card.title, card.siteText, card.note, card.host],
    ['A page', 'What it says of itself', 'mine', 'example.com'],
  )
})

// Present but empty would tell App the slides had been fetched already, and an
// Instagram carousel would never open as one.
test('slides are absent until there are some', () => {
  assert.equal(mapItem(base).slides, undefined)
  assert.deepEqual(mapItem({ ...base, slides: ['/api/v1/files/s'] }).slides, ['/api/v1/files/s'])
})
