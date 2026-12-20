// saveCapture is the single save path: the item written immediately, its first
// job queued with it. Both callers (the HTTP route and Telegram) go through
// here, so these tests pin the shape both depend on.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { saveCapture } from '../../apps/server/capture.ts'
import { countItems } from '../../apps/server/core/db/items.ts'
import { db } from '../../apps/server/core/db/open.ts'
import { fresh, indexed, jobs, u } from '../helpers/library.ts'
import { ownerId as me } from '../../apps/server/core/db/open.ts'

beforeEach(fresh)

test('a link becomes a pending item, and its page is queued ahead of any import', async () => {
  const note = saveCapture(me(), { url: 'https://example.com/a' })
  assert.deepEqual([note.type, note.url, note.pending], ['link', 'https://example.com/a', true])
  assert.deepEqual(jobs(), [{ item: note.id, kind: 'fetch', reason: 'save', priority: 30 }])
})

test('a link to a video host is saved as a video', async () => {
  assert.equal(saveCapture(me(), { url: 'https://youtu.be/abc123' }).type, 'video')
})

test('the note that came with it is kept', async () => {
  assert.equal(saveCapture(me(), { url: 'https://example.com/a', note: 'for later' }).note, 'for later')
})

test('an item is never saved without the job that fetches it', async () => {
  db().exec("CREATE TRIGGER full BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'disk is full'); END")
  assert.throws(() => saveCapture(me(), { url: 'https://example.com/a' }), /disk is full/)
  assert.equal(countItems(u), 0)
})

test('it can be found by its address and its note before any work has run', async () => {
  const { id } = saveCapture(me(), { url: 'https://ouagadougou.example/a', note: 'for later' })
  assert.deepEqual([indexed('text:ouagadougou'), indexed('text:later')], [[id], [id]])
})
