// What a press of "Sort my saves" says of itself, on the web and the phone alike.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SpaceSort } from '@kothai/api'
import { sortLine, stillNews } from '@kothai/api/spaces'

const space = (n: number) => ({ id: `s${n}`, name: `S${n}`, made: true, count: 1 })
const sort = (more: Partial<SpaceSort>): SpaceSort => ({
  state: 'done',
  at: '2026-12-26T10:00:00.000Z',
  done: 0,
  total: 1814,
  left: 0,
  spaces: [],
  undo: false,
  ...more,
})

test('while it runs it says how far it is', () => {
  assert.equal(sortLine(sort({ state: 'running' })), 'Choosing your spaces…')
  assert.equal(sortLine(sort({ state: 'running', done: 400 })), 'Sorting your saves… 400 of 1,814')
})

test('done, it says what went where and what did not', () => {
  const spaces = Array.from({ length: 15 }, (_, i) => space(i))
  assert.equal(
    sortLine(sort({ spaces, left: 163 })),
    'Sorted 1,651 saves into 15 spaces. 163 didn’t clearly fit and were left alone.',
  )
  assert.equal(sortLine(sort({ spaces })), 'Sorted 1,814 saves into 15 spaces.')
  assert.equal(
    sortLine(sort({ spaces: [space(1)], total: 2, left: 1 })),
    'Sorted 1 save into 1 space. 1 didn’t clearly fit and was left alone.',
  )
})

test('with nothing placed it does not claim to have sorted anything', () => {
  assert.equal(sortLine(sort({ total: 0 })), 'Everything is sorted already.')
  assert.equal(sortLine(sort({ total: 3, left: 3 })), 'Nothing new fits your spaces.')
})

test('a failure says that nothing changed, and an undo that it is done', () => {
  assert.equal(sortLine(sort({ state: 'failed', error: 'HTTP 500' })), 'Sorting stopped, so nothing was changed.')
  assert.equal(sortLine(sort({ state: 'undone' })), 'Put back as it was.')
})

test('it is news for a day', () => {
  const at = Date.parse('2026-12-26T10:00:00.000Z')
  assert.equal(stillNews(sort({}), at + 23 * 3_600_000), true)
  assert.equal(stillNews(sort({}), at + 25 * 3_600_000), false)
})
