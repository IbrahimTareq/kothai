import assert from 'node:assert/strict'
import { test } from 'node:test'
import { landOn } from '../../apps/mobile/src/lib/pages.ts'

test('a swipe turns the page when it went far, or was a flick', () => {
  assert.equal(landOn(1, 1.5, 0, 3), 2)
  assert.equal(landOn(1, 0.5, 0, 3), 0)
  assert.equal(landOn(1, 1.3, 0, 3), 1)
  assert.equal(landOn(1, 1.1, 2, 3), 2)
  assert.equal(landOn(1, 0.9, -2, 3), 0)
})

test('one flicked back stays where it was', () => {
  assert.equal(landOn(1, 1.6, -2, 3), 1)
  assert.equal(landOn(1, 0.4, 2, 3), 1)
})

test('there is no page past the first or the last', () => {
  assert.equal(landOn(0, 0, -5, 3), 0)
  assert.equal(landOn(3, 3, 5, 3), 3)
})
