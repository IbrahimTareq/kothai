// GET /api/v1/changes: the offline cache's sync feed. Cursors are built by hand
// where a test needs one from another library; everything else walks the
// real cursor the route handed out.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { purgeDeleted } from '../../../apps/server/core/db/changes.ts'
import { addItem, deleteItem, patchItem } from '../../../apps/server/core/db/items.ts'
import { currentRev, db, openLibrary, ownerId } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { handleChanges } from '../../../apps/server/routes/changes.ts'
import { decodeCursor, encodeCursor } from '../../../apps/server/routes/cursor.ts'
import { mockRes, records } from '../../helpers/http.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

function changes(since?: string) {
  const { res, sent } = mockRes()
  const qs = since === undefined ? '' : `?since=${since}`
  handleChanges(me(), res, new URL(`http://x/api/v1/changes${qs}`))
  return sent
}

function start() {
  fresh()
  return changes().json().cursor as string
}

test('no since gives resync with a cursor', async () => {
  fresh()
  const sent = changes()
  assert.equal(sent.code, 200)
  const body = sent.json()
  assert.equal(body.resync, true)
  assert.equal(typeof body.cursor, 'string')
  assert.ok(decodeCursor(String(body.cursor)))
})

test('an item added after the cursor comes back in items; one updated comes back once', async () => {
  const cursor = start()
  const a = save({})
  patchItem(u, a.id, { title: 'patched' })
  const body = changes(cursor).json()
  assert.deepEqual(
    records(body.items).map(n => n.id),
    [a.id],
  )
  assert.equal(records(body.items)[0].title, 'patched')
  assert.deepEqual(body.deleted, [])
  assert.equal(records(changes(body.cursor as string).json().items).length, 0)
})

test('a deleted note’s id comes back in deleted', async () => {
  const a = save({})
  const cursor = changes().json().cursor as string
  deleteItem(u, a.id)
  assert.deepEqual(changes(cursor).json().deleted, [a.id])
})

test('a cursor from another library answers resync', async () => {
  start()
  const foreign = encodeCursor({ library: 'another', rev: currentRev(), spacesRev: spaces.spacesRev(u) })
  const body = changes(foreign).json()
  assert.equal(body.resync, true)
  assert.equal('items' in body, false)
})

test('a cursor from before the oldest deletion still remembered answers resync', () => {
  const stale = start()
  deleteItem(u, save().id)
  db().exec("UPDATE items SET deleted_at = '2020-01-01T00:00:00.000Z'")
  purgeDeleted()
  assert.equal(changes(stale).json().resync, true)
})

test('a cursor from before a restart still answers changes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-v1-'))
  const file = path.join(dir, 'library.db')
  openLibrary(file)
  const cursor = changes().json().cursor as string
  const { id } = addItem(ownerId(), { type: 'link', url: 'https://x/1', title: 'a' })
  db().close()
  openLibrary(file)
  const body = changes(cursor).json()
  db().close()
  rmSync(dir, { recursive: true })
  assert.deepEqual(
    records(body.items).map(n => n.id),
    [id],
  )
})

// The list itself is not sent: with every canvas in it, each card moved would
// have gone to every open tab.
test('a change to any space, its canvas included, is said and not sent', async () => {
  const cursor = start()
  save({})
  const quiet = changes(cursor).json()
  assert.equal(quiet.spacesChanged, false)
  const s = spaces.create(u, { name: 'S' })
  const made = changes(quiet.cursor as string).json()
  assert.deepEqual([made.spacesChanged, 'spaces' in made], [true, false])
  spaces.update(u, s.id, { canvas: { nodes: [], edges: [] } })
  const drawn = changes(made.cursor as string).json()
  assert.equal(drawn.spacesChanged, true)
  assert.equal(changes(drawn.cursor as string).json().spacesChanged, false)
})

test('changes say how many items are still being worked on', () => {
  const cursor = start()
  save({ pending: true })
  assert.equal(changes(cursor).json().pending, 1)
})

test('a malformed since is 400 bad_cursor', async () => {
  start()
  const partial = encodeCursor({ library: 'x', rev: 'nope' })
  const fractional = encodeCursor({ library: 'x', rev: 1.5, spacesRev: 0 })
  for (const since of ['%%%', Buffer.from('7').toString('base64url'), partial, fractional]) {
    const sent = changes(since)
    assert.equal(sent.code, 400)
    assert.equal(sent.json().code, 'bad_cursor')
  }
})
