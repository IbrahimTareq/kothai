// POST /api/v1/save: the share-extension path. A fresh note per call, with the
// optional note stored as the note's own mindNote.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { getItem, listItems } from '../../../apps/server/core/db/items.ts'
import { handleSaveV1 } from '../../../apps/server/routes/v1.ts'
import { mockReq, mockRes } from '../../helpers/http.ts'
import { fresh, u } from '../../helpers/library.ts'

async function post(body: unknown) {
  const { res, sent } = mockRes()
  await handleSaveV1(mockReq({ method: 'POST', body: JSON.stringify(body) }), res)
  return sent
}

test('a body that is not JSON is 400 bad_json, not an uncoded 500', async () => {
  const { res, sent } = mockRes()
  await handleSaveV1(mockReq({ method: 'POST', body: '{nope' }), res)
  assert.equal(sent.code, 400)
  assert.equal(sent.json().code, 'bad_json')
})

test('saves a link and its note', async () => {
  fresh()
  const sent = await post({ url: 'https://example.com/a', note: 'read this on the train' })
  assert.equal(sent.code, 200)
  const note = sent.json().note as Record<string, unknown>
  assert.equal(note.url, 'https://example.com/a')
  assert.equal(note.mindNote, 'read this on the train')
  assert.equal(getItem(u, note.id as string)?.note, 'read this on the train')
})

test('the note is clipped to 4000 characters, as a mindNote edit is', async () => {
  fresh()
  const sent = await post({ url: 'https://example.com/b', note: 'x'.repeat(5000) })
  assert.equal((sent.json().note as Record<string, unknown>).mindNote, 'x'.repeat(4000))
})

test('a save without a note writes no mindNote', async () => {
  fresh()
  const sent = await post({ url: 'https://example.com/c' })
  assert.equal(sent.code, 200)
  assert.equal((sent.json().note as Record<string, unknown>).mindNote, undefined)
})

test('a non-link is 400 links_only', async () => {
  fresh()
  for (const body of [{ url: 'not a link' }, {}, { url: 5 }, 'nope']) {
    const sent = await post(body)
    assert.equal(sent.code, 400)
    assert.equal(sent.json().code, 'links_only')
  }
  assert.equal(listItems(u).length, 0)
})
