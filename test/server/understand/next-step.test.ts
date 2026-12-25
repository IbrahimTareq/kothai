// What an item still needs, from what it carries and which AI roles are on.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, ownerId, transaction } from '../../../apps/server/core/db/open.ts'
import { addItem, getItem, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import type { Item, NewItem, Patch } from '../../../apps/server/core/db/items.ts'
import { setOriginal, setThumb } from '../../../apps/server/core/db/files.ts'
import { nextSteps } from '../../../apps/server/understand/next-step.ts'

const OFF = { llm: false, embed: false, vision: false, speech: false }
const ALL = { llm: true, embed: true, vision: true, speech: true }
const AT = '2026-01-01T00:00:00.000Z'
const NO = { extract: false }
const SAVE = { extract: true }

function item(
  more: Partial<NewItem> & { thumb?: boolean; original?: boolean; article?: string; patch?: Patch } = {},
): Item {
  _useMemoryDb()
  const u = ownerId()
  return transaction(() => {
    const { thumb, original, article, patch, ...rest } = more
    const { id } = addItem(u, { type: 'link', url: 'https://example.com/a', title: 'a', ...rest })
    if (thumb) setThumb(u, id, { name: 'a.jpg', ratio: 1 })
    if (original) setOriginal(u, id, 'a.png')
    if (article) setContent(u, id, 'page', article)
    if (patch) patchItem(u, id, patch)
    const got = getItem(u, id)
    assert.ok(got)
    return got
  })
}

test('a new link with AI off is fetched, then indexed', () => {
  assert.deepEqual(nextSteps(item(), OFF, NO), ['fetch', 'index'])
  assert.deepEqual(nextSteps(item({ fetchedAt: AT }), OFF, NO), ['index'])
})

test('a save owes fetch, extract, label, index in that order', () => {
  assert.deepEqual(nextSteps(item({ siteText: 'A café' }), ALL, SAVE), ['fetch', 'extract', 'label', 'index'])
})

// Re-tag, an import and the backlog offer never have a model read a save again.
test('extract is not owed without opts.extract', () => {
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, siteText: 'A café' }), ALL, NO), ['label', 'index'])
})

test('extract is not owed once extracted_at is set', () => {
  const done = { fetchedAt: AT, siteText: 'A café', thumb: true, extractedAt: AT }
  assert.deepEqual(nextSteps(item(done), ALL, SAVE), ['label', 'index'])
})

test('with only a text model, extract is owed for an item with text, and not for an image save with no text', () => {
  const llm = { ...OFF, llm: true }
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, siteText: 'A café' }), llm, SAVE), ['extract', 'label', 'index'])
  const image = { type: 'image', url: null, thumb: true, original: true } as const
  assert.deepEqual(nextSteps(item(image), llm, SAVE), ['index'])
  assert.deepEqual(nextSteps(item(image), { ...OFF, vision: true }, SAVE), ['extract', 'index'], 'its picture, seen')
})

test('with only a vision model, extract is owed for a picture, and not for text alone', () => {
  const vision = { ...OFF, vision: true }
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, siteText: 'A café' }), vision, SAVE), ['index'])
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, siteText: 'A café', thumb: true }), vision, SAVE), [
    'extract',
    'index',
  ])
})

test('with no model at all, extract is not owed', () => {
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, siteText: 'A café', thumb: true }), OFF, SAVE), ['index'])
})

test('an Instagram post is never labelled from its address alone', () => {
  const url = 'https://www.instagram.com/reel/abc/'
  const llm = { ...OFF, llm: true }
  assert.deepEqual(nextSteps(item({ url }), llm, NO), ['fetch', 'index'])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT }), llm, NO), ['index'], 'fetched, and nothing came')
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, siteText: 'hi' }), llm, NO), ['label', 'index'])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, imageText: 'DON’T do this in Tokyo' }), llm, NO), [
    'label',
    'index',
  ])
  assert.deepEqual(nextSteps(item({ url, fetchedAt: AT, siteTitle: 'From the export' }), llm, NO), ['label', 'index'])
})

test('any other link is labelled from its address when the fetch has failed', () => {
  assert.deepEqual(nextSteps(item({ fetchTries: 1 }), { ...OFF, llm: true }, NO), ['label', 'index'])
})

test('nothing but the index is owed once every step has run', () => {
  assert.deepEqual(nextSteps(item({ fetchedAt: AT, labelledAt: AT }), ALL, NO), ['index'])
  assert.deepEqual(
    nextSteps(item({ fetchedAt: AT }), { ...OFF, embed: true }, NO),
    ['index'],
    'with no language model there is nothing to label with',
  )
})

test('a note has nothing to fetch, and is labelled from what it says', () => {
  assert.deepEqual(nextSteps(item({ type: 'note', url: null, note: 'Shopping' }), ALL, NO), ['label', 'index'])
})

// With nothing to read, the model was handed an empty string and made a title,
// summary and tags up from it.
test('an item with nothing to read is not labelled', () => {
  const llm = { ...OFF, llm: true }
  assert.deepEqual(nextSteps(item({ type: 'pdf', url: null, fetchedAt: AT }), llm, NO), ['index'], 'a PDF with no text')
  assert.deepEqual(
    nextSteps(item({ type: 'image', url: null, thumb: true }), llm, NO),
    ['index'],
    'an image, no vision',
  )
  assert.deepEqual(nextSteps(item({ type: 'note', url: null, note: '' }), llm, NO), ['index'])
  assert.deepEqual(nextSteps(item({ type: 'image', url: null, imageText: 'a sign' }), llm, NO), ['label', 'index'])
})

// A PDF's text is read before anything is decided from it; one that has been
// read, or failed to be, is not owed another.
test('a PDF is read first, once', () => {
  const pdf = { type: 'pdf', url: null } as const
  assert.deepEqual(nextSteps(item(pdf), ALL, NO), ['read', 'index'])
  assert.deepEqual(nextSteps(item({ ...pdf, fetchedAt: AT }), ALL, NO), ['index'])
  assert.deepEqual(nextSteps(item({ ...pdf, fetchTries: 1 }), ALL, NO), ['index'])
})
