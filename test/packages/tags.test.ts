import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shownTags } from '@kothai/api/tags'

test('a card shows three tags, and never whose post it is', () => {
  assert.deepEqual(shownTags(['@chef', 'food', 'pasta', 'rome', 'trip']), ['food', 'pasta', 'rome'])
  assert.deepEqual(shownTags(['@chef']), [])
})
