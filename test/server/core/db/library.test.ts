// Emptying the library: the Settings "danger zone", and the first half of a
// restore. Content goes; the way in and the settings stay.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, currentRev, db, libraryId, ownerId } from '../../../../apps/server/core/db/open.ts'
import { addItem, countItems, deleteItem } from '../../../../apps/server/core/db/items.ts'
import { setThumb } from '../../../../apps/server/core/db/files.ts'
import { clearLibrary } from '../../../../apps/server/core/db/library.ts'
import { trashItem } from '../../../../apps/server/core/db/trash.ts'
import * as spaces from '../../../../apps/server/core/db/spaces.ts'
import * as chats from '../../../../apps/server/core/db/chats.ts'
import * as settings from '../../../../apps/server/core/db/settings.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

test('clearLibrary empties every content table, counts what went, and leaves it usable', () => {
  const a = addItem(u, { type: 'link', url: 'https://x/1', title: 'a', tags: ['t', 'v'] })
  addItem(u, { type: 'link', url: 'https://x/2', title: 'b', tags: ['t'] })
  deleteItem(u, addItem(u, { type: 'link', url: 'https://x/3', title: 'gone' }).id)
  setThumb(u, a.id, { name: 'a.jpg', ratio: 1 })
  const parent = spaces.create(u, { name: 'Parent' })
  const child = spaces.create(u, { name: 'Child', parentId: parent.id })
  spaces.addItems(u, child.id, [a.id])
  chats.appendExchange(u, null, { text: 'q', image: 'q.png' }, { text: 'a' })
  settings.save(u, { configured: true, models: { llm: 'm' } })
  const before = libraryId()
  const rev = currentRev()

  assert.deepEqual(clearLibrary(u), { items: 2, spaces: 2, chats: 1, tags: 2 })
  for (const t of ['items', 'item_tags', 'files', 'spaces', 'space_items', 'chats', 'chat_messages', 'jobs'])
    assert.equal(db().prepare(`SELECT count(*) AS n FROM ${t}`).get()?.n, 0, t)
  assert.notEqual(libraryId(), before, 'every client starts afresh')
  assert.ok(currentRev() >= rev, 'the counter never goes back')
  assert.equal(settings.isConfigured(u), true)
  assert.equal(settings.get(u).llm, 'm')
  addItem(u, { type: 'link', url: 'https://x/1', title: 'again' })
  assert.equal(countItems(u), 1)
})

test('what is in the trash goes with the library, and its tags are not counted', () => {
  addItem(u, { type: 'link', url: 'https://x/1', title: 'a', tags: ['live', 'both'] })
  trashItem(u, addItem(u, { type: 'link', url: 'https://x/2', title: 'b', tags: ['both', 'trashed'] }).id)
  assert.deepEqual(clearLibrary(u), { items: 1, spaces: 0, chats: 0, tags: 2 })
  for (const t of ['items', 'item_tags']) assert.equal(db().prepare(`SELECT count(*) AS n FROM ${t}`).get()?.n, 0, t)
})

test('clearing an empty library counts nothing', () => {
  assert.deepEqual(clearLibrary(u), { items: 0, spaces: 0, chats: 0, tags: 0 })
})
