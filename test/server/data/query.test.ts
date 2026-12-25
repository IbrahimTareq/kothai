import test from 'node:test'
import assert from 'node:assert/strict'
import { applyFilters, choicesOf, sourceKey } from '../../../apps/server/data/query.ts'
import type { ItemType } from '@kothai/api'

const N = (o: { id: string; type?: ItemType; url?: string }) => ({ type: 'link' as ItemType, url: null, ...o })
const LIB = [
  N({ id: 'a', type: 'video', url: 'https://www.instagram.com/reel/AAA/' }),
  N({ id: 'b', type: 'video', url: 'https://www.instagram.com/p/BBB/' }),
  N({ id: 'c', url: 'https://github.com/foo/bar' }),
  N({ id: 'd' }),
  N({ id: 'e', url: 'https://example.com/x' }),
]

test('sourceKey mirrors the client source predicates', () => {
  assert.equal(sourceKey(LIB[0]), 'reels')
  assert.equal(sourceKey(LIB[1]), 'igposts')
  assert.equal(sourceKey(LIB[2]), 'github')
  assert.equal(sourceKey(LIB[4]), 'web')
  assert.equal(sourceKey(LIB[3]), null)
})

test('applyFilters narrows by type and source', () => {
  assert.deepEqual(
    applyFilters(LIB, { type: 'video' }).map(n => n.id),
    ['a', 'b'],
  )
  assert.deepEqual(
    applyFilters(LIB, { source: 'reels' }).map(n => n.id),
    ['a'],
  )
  assert.equal(applyFilters(LIB, {}).length, 5, 'no filters returns everything, same order')
})

test('choicesOf counts types and sources', () => {
  const f = choicesOf(LIB, {})
  assert.deepEqual(f.types, { video: 2, link: 3 })
  assert.deepEqual(f.sources, { reels: 1, igposts: 1, github: 1, web: 1 })
})

// --- multi-select facets ----------------------------------------------------
// OR within a facet, AND across them. ANDing within a facet would always be
// empty (nothing is both a video and a link), which is why lists widen.

test('applyFilters: several types widen the set rather than narrowing it to nothing', () => {
  const notes = [N({ id: 'a', type: 'video' }), N({ id: 'b', type: 'link' })]
  assert.deepEqual(
    applyFilters(notes, { type: 'video,link' }).map(n => n.id),
    ['a', 'b'],
  )
  assert.deepEqual(
    applyFilters(notes, { type: ['video', 'link'] }).map(n => n.id),
    ['a', 'b'],
  )
})

test('applyFilters: several sources widen the same way', () => {
  const notes = [
    N({ id: 'a', url: 'https://www.tiktok.com/video/1' }),
    N({ id: 'b', url: 'https://www.instagram.com/p/X/' }),
    N({ id: 'c', url: 'https://example.com/thing' }),
  ]
  const got = applyFilters(notes, { source: 'tiktok,igposts' }).map(n => n.id)
  assert.ok(got.includes('a'), 'tiktok item kept')
  assert.ok(!got.includes('c'), 'unrelated item dropped')
})

test('applyFilters: facets AND together — type narrows a multi-source selection', () => {
  const notes = [
    N({ id: 'a', type: 'video', url: 'https://www.tiktok.com/video/1' }),
    N({ id: 'b', type: 'link', url: 'https://www.tiktok.com/video/2' }),
  ]
  assert.deepEqual(
    applyFilters(notes, { source: 'tiktok', type: 'video' }).map(n => n.id),
    ['a'],
  )
})

test('applyFilters: an empty list is not a filter', () => {
  const notes = [N({ id: 'a', type: 'video' }), N({ id: 'b', type: 'link' })]
  assert.equal(applyFilters(notes, { type: '' }).length, 2)
  assert.equal(applyFilters(notes, { type: [] }).length, 2)
  assert.equal(applyFilters(notes, { type: ',, ,' }).length, 2, 'a list of blanks is still no filter')
})

// --- when, tags, and what each choice would leave -----------------------------

const DATED = [
  { ...N({ id: 'a', type: 'video', url: 'https://www.tiktok.com/video/1' }), createdAt: '2025-03-01T00:00:00.000Z' },
  { ...N({ id: 'b', type: 'video', url: 'https://www.tiktok.com/video/2' }), createdAt: '2025-11-01T00:00:00.000Z' },
  { ...N({ id: 'c', url: 'https://www.instagram.com/reel/A/' }), createdAt: '2024-03-01T00:00:00.000Z' },
].map((n, i) => ({ ...n, tags: [['book', 'diy'], ['bookmark', 'diy', '@maker'], ['diy']][i] }))

test('a year or a month, and every tag asked for', () => {
  const ids = (on: Parameters<typeof applyFilters>[1]) => applyFilters(DATED, on).map(n => n.id)
  assert.deepEqual(ids({ when: '2025' }), ['a', 'b'])
  assert.deepEqual(ids({ when: '2025-03' }), ['a'])
  assert.deepEqual(ids({ tag: 'diy' }), ['a', 'b', 'c'])
  assert.deepEqual(ids({ tag: 'diy,book' }), ['a'], 'one more narrows')
})

test('a choice says what it would leave with the others as they are, and not itself', () => {
  const c = choicesOf(DATED, { source: 'tiktok', when: '2025' })
  assert.deepEqual(c.sources, { tiktok: 2 }, 'the reel is from another year')
  assert.deepEqual(c.when, { 2025: 2, '2025-03': 1, '2025-11': 1 })
  assert.deepEqual(choicesOf(DATED, { when: '2024' }).when['2025'], 2, 'another year can still be picked')
  assert.deepEqual(c.tags[0], { tag: 'diy', count: 2 })
  assert.ok(!c.tags.some(t => t.tag.startsWith('@')), 'who posted it is not what it is about')
})

test('a tag is found by any part of it, those that start with it first', () => {
  const found = (q: string) => choicesOf(DATED, {}, q).tags.map(t => t.tag)
  assert.deepEqual(found('BOOK'), ['book', 'bookmark'])
  assert.deepEqual(found('mark'), ['bookmark'])
  assert.deepEqual(found('zebra'), [])
})
