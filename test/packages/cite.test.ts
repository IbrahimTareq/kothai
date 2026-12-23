// What a bracket number in an answer opens. A new answer numbers passages; an
// answer from before that numbered its items, and its chat must still open them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { citeTable } from '@kothai/api'
import type { Item, SourcePassage } from '@kothai/api'

const item = (id: string, passages?: SourcePassage[]): Item => ({
  id,
  type: 'link',
  url: null,
  title: id,
  summary: '',
  category: '',
  note: '',
  tags: [],
  account: null,
  siteTitle: null,
  siteText: null,
  siteName: null,
  thumb: null,
  thumbRatio: null,
  slides: [],
  file: null,
  createdAt: '2026-01-01T00:00:00Z',
  pending: false,
  fetched: true,
  ...(passages ? { passages } : {}),
})
const passage = (n: number, id: number): SourcePassage => ({
  n,
  id,
  kind: 'body',
  text: `passage ${id}`,
  at: null,
  page: null,
  foundId: null,
})

test('citeTable maps a number to its passage', () => {
  const a = item('a', [passage(1, 10), passage(2, 11)])
  const b = item('b', [passage(3, 20)])
  const table = citeTable([a, b])
  assert.deepEqual(table.get(2), { item: a, passage: passage(2, 11) })
  assert.deepEqual(table.get(3), { item: b, passage: passage(3, 20) })
  assert.equal(table.get(4), undefined)
})

test('citeTable falls back to the nth item for an old chat', () => {
  const a = item('a')
  const b = item('b')
  const table = citeTable([a, b])
  assert.deepEqual(table.get(1), { item: a, passage: null })
  assert.deepEqual(table.get(2), { item: b, passage: null })
  assert.equal(table.get(3), undefined)
})
