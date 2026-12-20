import test from 'node:test'
import assert from 'node:assert/strict'
import { applyFilters, facetsOf, sourceKey } from '../../../apps/server/data/query.ts'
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

test('facetsOf counts types and sources', () => {
  const f = facetsOf(LIB)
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
