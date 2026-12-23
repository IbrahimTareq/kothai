// The items store: one saved thing, its tags, text and files.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, currentRev, db, nextRev, ownerId, transaction } from '../../../../apps/server/core/db/open.ts'
import * as items from '../../../../apps/server/core/db/items.ts'
import { findByCanonicalUrl } from '../../../../apps/server/core/db/links.ts'
import * as files from '../../../../apps/server/core/db/files.ts'
import * as changes from '../../../../apps/server/core/db/changes.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

const link = (url = 'https://example.com/a', more: Partial<items.NewItem> = {}): items.Item =>
  items.addItem(u, { type: 'link', url, title: url, ...more })
const get = (id: string) => {
  const item = items.getItem(u, id)
  assert.ok(item, `no item ${id}`)
  return item
}

test('a new item reads back as it was saved', () => {
  const item = link('https://www.Example.com/a/?utm_source=x', {
    title: 'A',
    tags: ['one', 'two'],
    tagsEdited: true,
    account: 'someone',
    siteTitle: 'Export title',
    note: 'mine',
    createdAt: '2024-01-02T03:04:05.000Z',
  })
  const got = get(item.id)
  assert.deepEqual(got, item)
  assert.equal(got.title, 'A')
  assert.deepEqual(got.tags, ['one', 'two'])
  assert.equal(got.tagsEdited, true)
  assert.equal(got.createdAt, '2024-01-02T03:04:05.000Z')
  assert.equal(got.category, 'General')
  assert.equal(got.fetchedAt, null)
  assert.equal(got.thumb, null)
  assert.equal(findByCanonicalUrl(u, 'http://example.com/a'), item.id, 'found by the link it really is')
  assert.equal(findByCanonicalUrl(u, 'https://example.com/b'), null)
})

test('two items saved at the same moment list newest-added first', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const a = link('https://x/1', { createdAt: at })
  const b = link('https://x/2', { createdAt: at })
  const older = link('https://x/3', { createdAt: '2025-01-01T00:00:00.000Z' })
  assert.deepEqual(
    items.listItems(u).map(i => i.id),
    [b.id, a.id, older.id],
  )
  assert.equal(items.countItems(u), 3)
})

test('patchItem changes what it names and takes a new rev', () => {
  const item = link()
  const patched = items.patchItem(u, item.id, { title: 'New', labelledAt: '2026-01-01T00:00:00.000Z' })
  assert.equal(patched?.title, 'New')
  assert.equal(patched?.url, item.url)
  assert.ok(patched && patched.rev > item.rev)
})

test('a patch that changes nothing takes no new rev', () => {
  const item = link()
  const at = currentRev()
  assert.deepEqual(items.patchItem(u, item.id, { title: item.title }), item)
  assert.equal(currentRev(), at)
})

test('tags: an edit marks them as the person’s own, even when it removes every one', () => {
  const item = link(undefined, { tags: ['a'] })
  items.setTags(u, item.id, ['b', 'c'], { edited: false })
  assert.deepEqual([get(item.id).tags, get(item.id).tagsEdited], [['b', 'c'], false])
  items.setTags(u, item.id, [], { edited: true })
  assert.deepEqual([get(item.id).tags, get(item.id).tagsEdited], [[], true])
  const at = currentRev()
  items.setTags(u, item.id, [], { edited: true })
  assert.equal(currentRev(), at, 'the same edit again changes nothing')
})

test('content is replaced by a later fetch, but never what a person typed', () => {
  const page = link('https://x/1')
  items.setContent(u, page.id, 'page', 'first')
  items.setContent(u, page.id, 'captions', 'second')
  assert.deepEqual(get(page.id).content, { source: 'captions', text: 'second' })
  const typed = link('https://x/2')
  items.setContent(u, typed.id, 'typed', 'my words')
  items.setContent(u, typed.id, 'page', 'their words')
  assert.deepEqual(get(typed.id).content, { source: 'typed', text: 'my words' })
})

test('the list carries typed text but not a whole article', () => {
  const page = link('https://x/1')
  items.setContent(u, page.id, 'page', 'a long article')
  const typed = link('https://x/2')
  items.setContent(u, typed.id, 'typed', 'my words')
  const byId = new Map(items.listItems(u).map(i => [i.id, i]))
  assert.equal(byId.get(page.id)?.typed, null)
  assert.equal(byId.get(typed.id)?.typed, 'my words')
})

test('a thumbnail keeps its file id when it is replaced, so old chats keep their picture', () => {
  const item = link()
  files.setThumb(u, item.id, { name: 'meta-a.jpg', ratio: 1.5 })
  const before = get(item.id).thumb
  files.setThumb(u, item.id, { name: 'meta-a.png', ratio: 0.5 })
  assert.deepEqual(get(item.id).thumb, { id: before?.id, name: 'meta-a.png', ratio: 0.5 })
})

test('slides keep their order, and fileNames lists everything an item owns', () => {
  const item = link()
  files.setThumb(u, item.id, { name: 't.jpg', ratio: 1 })
  files.setSlides(u, item.id, ['s0.jpg', 's1.jpg'])
  assert.deepEqual(
    get(item.id).slides.map(s => s.name),
    ['s0.jpg', 's1.jpg'],
  )
  assert.deepEqual(files.fileNames(u, item.id).sort(), ['s0.jpg', 's1.jpg', 't.jpg'])
})

test('deleting an item leaves only a marker', () => {
  const item = link('https://x/1', { tags: ['a'], note: 'private' })
  items.setContent(u, item.id, 'page', 'text')
  files.setThumb(u, item.id, { name: 't.jpg', ratio: 1 })
  const since = currentRev()
  assert.equal(items.deleteItem(u, item.id), true)
  assert.equal(items.deleteItem(u, item.id), false)
  assert.equal(items.getItem(u, item.id), null)
  assert.equal(items.patchItem(u, item.id, { title: 'ghost' }), null)
  assert.deepEqual(items.listItems(u), [])
  assert.equal(items.countItems(u), 0)
  assert.equal(findByCanonicalUrl(u, 'https://x/1'), null)
  for (const t of ['item_tags', 'contents', 'files'])
    assert.equal(db().prepare(`SELECT count(*) AS n FROM ${t}`).get()?.n, 0, t)
  assert.deepEqual(changes.deletedSince(u, since), [item.id])
  const row = db().prepare('SELECT title, url, note FROM items').get()
  assert.deepEqual({ ...row }, { title: '', url: null, note: '' }, 'what was deleted is not kept beside the marker')
})

test('the changes feed answers what moved after a rev, and nothing else', () => {
  const a = link('https://x/1')
  const b = link('https://x/2')
  const since = currentRev()
  items.patchItem(u, b.id, { title: 'B' })
  assert.deepEqual(
    changes.itemsChangedSince(u, since).map(i => i.id),
    [b.id],
  )
  assert.deepEqual(changes.deletedSince(u, since), [])
  items.deleteItem(u, a.id)
  assert.deepEqual(changes.deletedSince(u, since), [a.id])
})

test('old deletion markers are purged, and a client from before them is told to start afresh', () => {
  const a = link('https://x/1')
  const since = currentRev()
  assert.equal(changes.canAnswerFrom(since), true)
  items.deleteItem(u, a.id)
  changes.purgeDeleted()
  assert.deepEqual(changes.deletedSince(u, since), [a.id], 'a recent deletion is kept')
  db().exec("UPDATE items SET deleted_at = '2020-01-01T00:00:00.000Z'")
  changes.purgeDeleted()
  assert.equal(db().prepare('SELECT count(*) AS n FROM items').get()?.n, 0)
  assert.equal(changes.canAnswerFrom(since), false)
  assert.equal(changes.canAnswerFrom(currentRev()), true)
})

test('another user sees and changes nothing', () => {
  const item = link('https://x/1', { tags: ['a'] })
  const other = 'someone-else'
  db().prepare("INSERT INTO users (id, created_at) VALUES (?, 'z')").run(other)
  assert.equal(items.getItem(other, item.id), null)
  assert.equal(items.patchItem(other, item.id, { title: 'x' }), null)
  assert.equal(items.deleteItem(other, item.id), false)
  assert.equal(items.setTags(other, item.id, ['x'], { edited: true }), null)
  assert.equal(items.setContent(other, item.id, 'page', 'x'), null)
  assert.equal(findByCanonicalUrl(other, 'https://x/1'), null)
  assert.deepEqual(items.listItems(other), [])
  assert.deepEqual(changes.itemsChangedSince(other, 0), [])
  files.setThumb(other, item.id, { name: 'x.jpg', ratio: 1 })
  assert.deepEqual(files.fileNames(other, item.id), [])
  assert.deepEqual(get(item.id), item)
})

test('a store call inside a transaction that fails is undone with it', () => {
  assert.throws(() =>
    transaction(() => {
      link('https://x/1')
      nextRev()
      throw new Error('late')
    }),
  )
  assert.equal(items.countItems(u), 0)
})

test('a new item has no points and is not pointed', () => {
  const item = link()
  assert.deepEqual([item.points, item.pointedAt], ['', null])
})

const pointed = (): string => {
  const { id } = link()
  items.setContent(u, id, 'article', 'the text')
  items.patchItem(u, id, { points: 'one\ntwo', pointedAt: '2026-01-01T00:00:00.000Z' })
  return id
}

test('setContent with different text clears pointedAt but keeps points', () => {
  const id = pointed()
  items.setContent(u, id, 'article', 'other text')
  assert.deepEqual([get(id).points, get(id).pointedAt], ['one\ntwo', null])
})

test('setContent with the same text keeps pointedAt', () => {
  const id = pointed()
  items.setContent(u, id, 'article', 'the text')
  items.setContent(u, id, 'page', 'the text')
  assert.equal(get(id).pointedAt, '2026-01-01T00:00:00.000Z')
})

test('a deleted item keeps none of its key points', () => {
  const id = pointed()
  items.deleteItem(u, id)
  assert.equal(db().prepare('SELECT points FROM items WHERE id = ?').get(id)?.points, '')
})
