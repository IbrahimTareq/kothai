// fileIntoSpaces owns the Space-filing block the import route used to carry.
// Tested directly rather than through the route: the route tests register
// only the real importers, and a mock.module of the importer registry is
// per test file, so a test-only importer would replace the real ones for
// every other test in import-route.test.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalUrl } from '../../../apps/server/links/canonical.ts'
import { fileIntoSpaces } from '../../../apps/server/import/spaces.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { fresh, save, u } from '../../helpers/library.ts'

const URL_ = 'https://example.com/a'
// byUrl is keyed by canonical url, as the route builds it.
const byUrl = new Map([[canonicalUrl(URL_), 'note-1']])

test('a name collision with a smart Space mirrors into "<name> (<label>)"', () => {
  fresh()
  save({ id: 'note-1', url: URL_ })
  save({ id: 'hand' })
  const smart = spaces.create(u, { name: 'Recipes', tags: ['cooking'] })
  spaces.addItems(u, smart.id, ['hand'])
  const result = fileIntoSpaces(u, [{ name: 'Recipes', urls: [URL_] }], byUrl, 'Raindrop')
  assert.deepEqual(result, { touched: 1, unresolved: 0 })
  const mirror = spaces.all(u).find(s => s.name === 'Recipes (Raindrop)')
  assert.ok(mirror, 'the mirror Space should name the importing platform')
  assert.deepEqual(mirror.itemIds, ['note-1'])
  assert.deepEqual(spaces.get(u, smart.id)?.itemIds, ['hand'], 'the smart Space is untouched')
})

test('members whose notes do not exist are counted as unresolved', () => {
  fresh()
  save({ id: 'note-1', url: URL_ })
  const result = fileIntoSpaces(u, [{ name: 'Misc', urls: [URL_, 'https://example.com/missing'] }], byUrl, 'Raindrop')
  assert.deepEqual(result, { touched: 1, unresolved: 1 })
})
