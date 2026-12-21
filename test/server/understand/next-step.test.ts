// What an item still needs, from what it carries and which AI roles are on.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, ownerId, transaction } from '../../../apps/server/core/db/open.ts'
import { addItem, getItem, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import type { Item, NewItem, Patch } from '../../../apps/server/core/db/items.ts'
import { setThumb } from '../../../apps/server/core/db/files.ts'
import { nextSteps } from '../../../apps/server/understand/next-step.ts'

const OFF = { llm: false, embed: false, vision: false }
const ALL = { llm: true, embed: true, vision: true }
const AT = '2026-01-01T00:00:00.000Z'
const LONG = 'a caption of easily fifteen plain words so that nobody needs to look at the picture to know it'

function item(more: Partial<NewItem> & { thumb?: boolean; article?: string; patch?: Patch } = {}): Item {
  _useMemoryDb()
  const u = ownerId()
  return transaction(() => {
    const { thumb, article, patch, ...rest } = more
    const { id } = addItem(u, { type: 'link', url: 'https://example.com/a', title: 'a', ...rest })
    if (thumb) setThumb(u, id, { name: 'a.jpg', ratio: 1 })
    if (article) setContent(u, id, 'page', article)
    if (patch) patchItem(u, id, patch)
    const got = getItem(u, id)
    assert.ok(got)
    return got
  })
}

test('a new link with AI off is fetched, then indexed', () => {
  assert.deepEqual(nextSteps(item(), OFF), ['fetch', 'index'])
  assert.deepEqual(nextSteps(item({ fetchedAt: AT }), OFF), ['index'])
})

test('a thin caption gets its picture described first, a long one does not', () => {
  const thin = { fetchedAt: AT, thumb: true, siteText: 'Follow for more #fyp @someone' }
  assert.deepEqual(nextSteps(item(thin), ALL), ['describe', 'label', 'index'])
  assert.deepEqual(nextSteps(item({ ...thin, siteText: LONG }), ALL), ['label', 'index'])
  assert.deepEqual(nextSteps(item({ ...thin, article: LONG }), ALL), ['label', 'index'])
  assert.deepEqual(nextSteps(item(thin), { ...ALL, vision: false }), ['label', 'index'])
  assert.deepEqual(nextSteps(item({ ...thin, thumb: false }), ALL), ['label', 'index'])
  assert.deepEqual(nextSteps(item({ ...thin, describedAt: AT }), ALL), ['label', 'index'])
})

test('an Instagram post is never labelled from its address alone', () => {
  const url = 'https://www.instagram.com/reel/abc/'
  const llm = { ...OFF, llm: true }
  assert.deepEqual(nextSteps(item({ url }), llm), ['fetch', 'index'])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT }), llm), ['index'], 'fetched, and nothing came')
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, siteText: 'hi' }), llm), ['label', 'index'])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, imageText: 'DON’T do this in Tokyo' }), llm), [
    'label',
    'index',
  ])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, siteTitle: 'From the export' }), llm), ['label', 'index'])
})

test('any other link is labelled from its address when the fetch has failed', () => {
  assert.deepEqual(nextSteps(item({ fetchTries: 1 }), { ...OFF, llm: true }), ['label', 'index'])
})

test('nothing but the index is owed once every step has run', () => {
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, labelledAt: AT }), ALL), ['index'])
  assert.deepEqual(
    nextSteps(item({ fetchedAt: AT }), { ...OFF, embed: true }),
    ['index'],
    'with no language model there is nothing to label with',
  )
})

test('a note has nothing to fetch, and is labelled from what it says', () => {
  assert.deepEqual(nextSteps(item({ type: 'note', url: null, note: 'Shopping' }), ALL), ['label', 'index'])
})

// With nothing to read, the model was handed an empty string and made a title,
// summary and tags up from it.
test('an item with nothing to read is not labelled', () => {
  const llm = { ...OFF, llm: true }
  assert.deepEqual(nextSteps(item({ type: 'pdf', url: null, fetchedAt: AT }), llm), ['index'], 'a PDF with no text')
  assert.deepEqual(nextSteps(item({ type: 'image', url: null, thumb: true }), llm), ['index'], 'an image, no vision')
  assert.deepEqual(nextSteps(item({ type: 'note', url: null, note: '' }), llm), ['index'])
  assert.deepEqual(nextSteps(item({ type: 'image', url: null, imageText: 'a sign' }), llm), ['label', 'index'])
})

// A PDF's text is read before anything is decided from it; one that has been
// read, or failed to be, is not owed another.
test('a PDF is read first, once', () => {
  const pdf = { type: 'pdf', url: null } as const
  assert.deepEqual(nextSteps(item(pdf), ALL), ['read', 'index'])
  assert.deepEqual(nextSteps(item({ ...pdf, fetchedAt: AT }), ALL), ['index'])
  assert.deepEqual(nextSteps(item({ ...pdf, fetchTries: 1 }), ALL), ['index'])
})
