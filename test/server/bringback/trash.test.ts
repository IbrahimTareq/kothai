// The trash: a deleted item keeps everything it had for thirty days, is seen
// nowhere meanwhile, and comes back whole or is wiped with its files.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// First: it fixes the uploads folder and stands in for the network and the AI.
import { reset, UPLOADS } from '../../helpers/work.ts'
import { emptyTrash, restoreItem, wipeExpired } from '../../../apps/server/bringback/trash.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { canAnswerFrom, deletedSince, itemsChangedSince, purgeDeleted } from '../../../apps/server/core/db/changes.ts'
import { setPictures, setOriginal } from '../../../apps/server/core/db/files.ts'
import { addItem, countItems, getItem, listItems, setContent } from '../../../apps/server/core/db/items.ts'
import type { Item } from '../../../apps/server/core/db/items.ts'
import { queue } from '../../../apps/server/core/db/jobs.ts'
import { passagesOf } from '../../../apps/server/core/db/passages.ts'
import { trashedAtLink } from '../../../apps/server/core/db/links.ts'
import { currentRev, db, openLibrary, ownerId } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { tagCounts } from '../../../apps/server/core/db/tags.ts'
import { listTrash, setKept, trashItem, untrashItem } from '../../../apps/server/core/db/trash.ts'
import { mergeDuplicates } from '../../../apps/server/core/merge-duplicates.ts'
import { removeItem } from '../../../apps/server/core/remove-item.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { call } from '../../helpers/call.ts'
import { fresh, indexed, jobs, save, u } from '../../helpers/library.ts'

beforeEach(async () => {
  await reset()
  fresh()
})

const DAY = 86_400_000
const AT = '2026-01-01T00:00:00.000Z'
// Nothing left for a model or a fetch to do.
const DONE = { fetchedAt: AT, extractedAt: AT, labelledAt: AT, pointedAt: AT }

const put = (name: string) => {
  writeFileSync(path.join(UPLOADS, name), name)
  return name
}
const onDisk = (name: string) => existsSync(path.join(UPLOADS, name))
const row = (id: string) => db().prepare('SELECT * FROM items WHERE id = ?').get(id)
const fileRows = (id: string) => db().prepare('SELECT name FROM files WHERE item_id = ?').all(id).length
const deletedDaysAgo = (id: string, days: number) =>
  db()
    .prepare('UPDATE items SET deleted_at = ? WHERE id = ?')
    .run(new Date(Date.now() - days * DAY).toISOString(), id)
const NOW = () => new Date().toISOString()
const trashed = () => listTrash(u).map(i => i.id)
function space(id: string) {
  const s = spaces.get(u, id)
  assert.ok(s, `no space ${id}`)
  return s
}
// The changes feed moves and passages are numbered again; all else is as it was.
function look(id: string) {
  const item = getItem(u, id)
  assert.ok(item, `item ${id} is gone`)
  const { rev, pending, ...rest } = item satisfies Item
  return { ...rest, passages: passagesOf(u, id).map(({ id: _, ...p }) => p) }
}

test('a trashed item is in no list, count, search, space or tag suggestion', () => {
  const { id } = save({ title: 'ouagadougou', tags: ['travel'], pending: true })
  const s = spaces.create(u, { name: 'Trips' })
  spaces.addItems(u, s.id, [id])
  const [since, spacesSince] = [currentRev(), spaces.spacesRev(u)]
  assert.equal(trashItem(u, id), true)
  assert.equal(getItem(u, id), null)
  assert.deepEqual(listItems(u), [])
  assert.equal(countItems(u), 0)
  assert.deepEqual(indexed('text:ouagadougou'), [])
  assert.deepEqual([space(s.id).itemIds, space(s.id).count], [[], 0])
  assert.deepEqual(spaces.all(u)[0].covers, [])
  assert.deepEqual([...tagCounts(u)], [])
  assert.deepEqual(jobs(), [])
  assert.deepEqual(deletedSince(u, since), [id])
  assert.ok(spaces.spacesRev(u) > spacesSince, 'another device hears that the space changed')
  assert.equal(trashItem(u, id), false, 'a second delete finds nothing')
})

test('one removed from a space by hand is not listed as removed while in the trash', () => {
  const { id } = save({ tags: ['travel'] })
  const s = spaces.create(u, { name: 'Trips', tags: ['travel'] })
  spaces.removeItem(u, s.id, id)
  trashItem(u, id)
  assert.deepEqual(space(s.id).removedIds, [])
  restoreItem(u, id)
  // Its tags match the rule, and the removal still wins.
  assert.deepEqual([space(s.id).itemIds, space(s.id).removedIds], [[], [id]])
})

test('the trash lists what is in it, last deleted first', () => {
  const [a, b, c] = [save({ title: 'a', tags: ['x'] }), save({ title: 'b' }), save({ title: 'c' })]
  for (const i of [b, a, c]) trashItem(u, i.id)
  deletedDaysAgo(b.id, 3)
  deletedDaysAgo(a.id, 2)
  deletedDaysAgo(c.id, 1)
  save({ title: 'live' })
  const list = listTrash(u)
  assert.deepEqual(
    list.map(i => i.title),
    ['c', 'a', 'b'],
  )
  assert.deepEqual([list[1].tags, list[1].deletedAt], [['x'], row(a.id)?.deleted_at])
})

test('restoring brings back the same text, tags, highlights, files and spaces', () => {
  const { id } = save({
    ...DONE,
    title: 'Pasta',
    note: 'for mum',
    tags: ['food', 'italian'],
    createdAt: AT,
    thumb: 'thumb.png',
    slides: ['one.png', 'two.png'],
  })
  setOriginal(u, id, 'orig.png')
  setPictures(u, id, 'inline', ['inline.png'])
  setContent(u, id, 'article', 'Brown the butter in ouagadougou.')
  assert.ok(typeof addHighlight(u, id, 0, 5) === 'object')
  writeWords(u, id)
  db().prepare('UPDATE items SET updated_at = ?, pointed_at = ? WHERE id = ?').run(AT, AT, id)
  const s = spaces.create(u, { name: 'Dinner' })
  spaces.addItems(u, s.id, [id])
  const before = look(id)
  assert.equal(before.highlights.length, 1)
  assert.equal(before.updatedAt, AT)

  trashItem(u, id)
  assert.equal(row(id)?.updated_at, AT)
  const [since, spacesSince] = [currentRev(), spaces.spacesRev(u)]
  const back = restoreItem(u, id)

  assert.equal(back?.id, id)
  assert.deepEqual(look(id), before)
  assert.equal(fileRows(id), 5)
  assert.deepEqual(indexed('text:ouagadougou'), [id])
  assert.deepEqual(space(s.id).itemIds, [id])
  assert.deepEqual(jobs(), [{ item: id, kind: 'index', reason: 'restore', priority: 20 }])
  assert.deepEqual(trashed(), [])
  assert.deepEqual(
    itemsChangedSince(u, since).map(i => i.id),
    [id],
    'another device hears that it is back',
  )
  assert.deepEqual(deletedSince(u, 0), [])
  assert.ok(spaces.spacesRev(u) > spacesSince)
  assert.equal(restoreItem(u, id), null, 'a second restore finds nothing')
})

test('restoring with a date gives it that date', () => {
  const { id } = save({ createdAt: AT })
  trashItem(u, id)
  assert.equal(restoreItem(u, id, { createdAt: '2026-05-05T00:00:00.000Z' })?.createdAt, '2026-05-05T00:00:00.000Z')
})

// Its jobs went with it, and a fetch that failed once is otherwise left to the
// job that is trying again.
test('restoring queues again what was unfinished', () => {
  const { id } = save({ fetchTries: 1 })
  queue(u, id, 'fetch', { priority: 10, reason: 'import' })
  const picture = save({ ...DONE, imageSource: 'https://example.com/p.png' })
  queue(u, picture.id, 'image', { priority: 10, reason: 'import' })
  for (const i of [id, picture.id]) trashItem(u, i)
  assert.deepEqual(jobs(), [])
  for (const i of [id, picture.id]) restoreItem(u, i)
  const kinds = (item: string) =>
    jobs()
      .filter(j => j.item === item)
      .map(j => j.kind)
      .sort()
  assert.deepEqual([kinds(id), kinds(picture.id)], [['fetch'], ['image', 'index']])
})

test('its card leaves a canvas and does not come back', () => {
  const [a, b] = [save(), save()]
  const s = spaces.create(u, { name: 'Board' })
  spaces.addItems(u, s.id, [a.id, b.id])
  const node = (id: string, itemId: string) => ({
    id,
    type: 'item' as const,
    itemId,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
  })
  spaces.update(u, s.id, {
    canvas: { nodes: [node('na', a.id), node('nb', b.id)], edges: [{ id: 'e', fromNode: 'na', toNode: 'nb' }] },
  })
  const drawn = () => [space(s.id).canvas?.nodes.map(n => n.id), space(s.id).canvas?.edges]
  trashItem(u, a.id)
  assert.deepEqual(drawn(), [['nb'], []])
  restoreItem(u, a.id)
  assert.deepEqual(drawn(), [['nb'], []])
  assert.ok(space(s.id).itemIds.includes(a.id))
})

// A device that has not heard of the delete still shows the item, and its
// buttons still send. The next three once reached what the trash was keeping.
test('a highlight removed by a device still showing the item is there after restoring', async () => {
  const { id } = save({ ...DONE })
  setContent(u, id, 'article', 'Brown the butter.')
  const h = addHighlight(u, id, 0, 5)
  assert.ok(typeof h === 'object')
  trashItem(u, id)
  const r = await call('DELETE', `/api/v1/items/${id}/highlights/${h.id}`)
  assert.deepEqual([r.status, r.body.code], [404, 'not_found'])
  assert.deepEqual(restoreItem(u, id)?.highlights, [h])
})

test('an item taken out of a space by a device still showing it is in the space after restoring', async () => {
  const { id } = save()
  const s = spaces.create(u, { name: 'Trips' })
  spaces.addItems(u, s.id, [id])
  trashItem(u, id)
  assert.equal((await call('DELETE', `/api/v1/spaces/${s.id}/items/${id}`)).status, 200)
  restoreItem(u, id)
  assert.deepEqual([space(s.id).itemIds, space(s.id).removedIds], [[id], []])
})

test('a canvas saved by a device still showing the item does not bring its card back', async () => {
  const [a, b] = [save(), save()]
  const s = spaces.create(u, { name: 'Board' })
  spaces.addItems(u, s.id, [a.id, b.id])
  const node = (id: string, itemId: string) => ({ id, type: 'item', itemId, x: 0, y: 0, width: 10, height: 10 })
  trashItem(u, a.id)
  const r = await call('PATCH', `/api/v1/spaces/${s.id}`, {
    canvas: { nodes: [node('na', a.id), node('nb', b.id)], edges: [{ id: 'e', fromNode: 'na', toNode: 'nb' }] },
  })
  assert.equal(r.status, 200)
  restoreItem(u, a.id)
  assert.deepEqual([space(s.id).canvas?.nodes.map(n => n.id), space(s.id).canvas?.edges], [['nb'], []])
})

test('restoring skips a space deleted meanwhile and joins one whose rule matches', () => {
  const { id } = save({ tags: ['food'] })
  const [gone, kept] = [spaces.create(u, { name: 'Gone' }), spaces.create(u, { name: 'Kept' })]
  for (const s of [gone, kept]) spaces.addItems(u, s.id, [id])
  trashItem(u, id)
  spaces.remove(u, gone.id)
  const rule = spaces.create(u, { name: 'Food', tags: ['food'] })
  const other = spaces.create(u, { name: 'Cars', tags: ['cars'] })
  assert.deepEqual(space(rule.id).itemIds, [])
  restoreItem(u, id)
  assert.equal(spaces.get(u, gone.id), null)
  assert.deepEqual(
    [kept, rule, other].map(s => space(s.id).itemIds),
    [[id], [id], []],
  )
})

test('restoring counts as keeping', () => {
  const { id } = save()
  trashItem(u, id)
  assert.equal(row(id)?.kept_at, null)
  restoreItem(u, id)
  assert.ok(Math.abs(Date.parse(String(row(id)?.kept_at)) - Date.now()) < 10_000)
})

test('keeping is recorded for a live item of this user, and changes nothing else', () => {
  const { id, rev, updatedAt } = save()
  assert.equal(setKept(u, id, AT), true)
  assert.equal(row(id)?.kept_at, AT)
  assert.equal(setKept('other', id, null), false)
  assert.equal(row(id)?.kept_at, AT)
  assert.equal(setKept(u, id, null), true)
  assert.equal(row(id)?.kept_at, null)
  assert.deepEqual([row(id)?.rev, row(id)?.updated_at], [rev, updatedAt])
  trashItem(u, id)
  assert.equal(setKept(u, id, AT), false)
})

test("a retry's client id can be used again while the item is in the trash", () => {
  const { id } = save({ clientId: 'phone-1' })
  trashItem(u, id)
  const again = addItem(u, { type: 'link', url: 'https://example.com/again', title: '', clientId: 'phone-1' })
  restoreItem(u, id)
  assert.equal(countItems(u), 2)
  assert.equal(getItem(u, again.id)?.clientId, 'phone-1')
})

test('a link in the trash is found in whatever form it comes, and only there', () => {
  const { id } = save({ url: 'https://example.com/a' })
  assert.equal(trashedAtLink(u, 'https://example.com/a'), null)
  trashItem(u, id)
  assert.equal(trashedAtLink(u, 'https://www.example.com/a?utm_source=x'), id)
  assert.equal(trashedAtLink(u, 'not a link'), null)
  assert.equal(trashedAtLink('other', 'https://example.com/a'), null)
  untrashItem(u, id)
  assert.equal(trashedAtLink(u, 'https://example.com/a'), null)
})

test('restoring a link saved again meanwhile works, and the next start folds the two', async () => {
  const first = save({ url: 'https://example.com/a', tags: ['old'] })
  trashItem(u, first.id)
  save({ url: 'https://example.com/a', tags: ['new'] })
  assert.equal(restoreItem(u, first.id)?.id, first.id)
  await mergeDuplicates({ backUp: false })
  assert.deepEqual(
    listItems(u).map(i => [i.id, i.tags]),
    [[first.id, ['old', 'new']]],
  )
})

test('emptying wipes the words and files', async () => {
  const { id } = save({ title: 'secret', note: 'mine', tags: ['t'], content: 'words', thumb: put('empty.png') })
  const s = spaces.create(u, { name: 'S' })
  spaces.addItems(u, s.id, [id])
  const live = save({ thumb: put('live.png') })
  const since = currentRev()
  trashItem(u, id)
  assert.ok(onDisk('empty.png'), 'kept while it is in the trash')
  assert.equal(await emptyTrash(u, NOW()), 1)
  assert.deepEqual([row(id)?.title, row(id)?.note, row(id)?.trashed], ['', '', 0])
  assert.equal(fileRows(id), 0)
  for (const table of ['item_tags', 'contents', 'space_items'])
    assert.equal(db().prepare(`SELECT 1 FROM ${table} WHERE item_id = ?`).get(id), undefined, table)
  assert.equal(onDisk('empty.png'), false)
  assert.deepEqual(listTrash(u), [])
  assert.deepEqual(deletedSince(u, since), [id])
  assert.equal(restoreItem(u, id), null)
  assert.ok(getItem(u, live.id) && onDisk('live.png'), 'what was not in the trash is untouched')
  assert.equal(await emptyTrash(u, NOW()), 0)
})

// Emptying waits on the disk, and a restore can arrive meanwhile. Either the
// item is back or it is wiped: never restored and then deleted as a live one.
test('an item restored while the trash is being emptied is not then deleted', async () => {
  const ids = [save({ thumb: put('r1.png') }).id, save({ thumb: put('r2.png') }).id]
  for (const id of ids) trashItem(u, id)
  const emptying = emptyTrash(u, NOW())
  const back = ids.map(id => restoreItem(u, id) !== null)
  await emptying
  assert.deepEqual(
    ids.map(id => getItem(u, id) !== null),
    back,
  )
})

test('the permanent delete takes a live item and a trashed one', async () => {
  const [live, binned] = [save({ thumb: put('p1.png') }), save({ thumb: put('p2.png') })]
  trashItem(u, binned.id)
  for (const { id } of [live, binned]) {
    assert.equal(await removeItem(u, id), true)
    assert.equal(await removeItem(u, id), false)
  }
  assert.deepEqual([onDisk('p1.png'), onDisk('p2.png'), trashed()], [false, false, []])
})

test('thirty days: 29 stays, 31 is wiped with its files', async () => {
  const [young, old] = [save({ thumb: put('young.png') }), save({ thumb: put('old.png') })]
  for (const { id } of [young, old]) trashItem(u, id)
  deletedDaysAgo(young.id, 29)
  deletedDaysAgo(old.id, 31)
  await wipeExpired()
  assert.deepEqual(trashed(), [young.id])
  assert.deepEqual([onDisk('young.png'), onDisk('old.png')], [true, false])
  // Its 90 days as a marker start now, not when it was deleted.
  assert.ok(Date.now() - Date.parse(String(row(old.id)?.deleted_at)) < 10_000)
  await wipeExpired(Date.now() + 2 * DAY)
  assert.deepEqual(trashed(), [])
})

test('the purge of old markers leaves the trash alone', () => {
  const { id } = save()
  trashItem(u, id)
  deletedDaysAgo(id, 100)
  purgeDeleted()
  assert.deepEqual(trashed(), [id])
  assert.ok(canAnswerFrom(0), 'nothing was purged, so no device has to start afresh')
})

test('starting the server wipes expired trash and its files', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-trash-'))
  const picture = path.join(dir, 'uploads', 'forgotten.png')
  mkdirSync(path.dirname(picture))
  writeFileSync(picture, 'x')
  const file = path.join(dir, 'library.db')
  openLibrary(file)
  const { id } = addItem(ownerId(), { type: 'link', url: null, title: 'Forgotten' })
  db()
    .prepare(
      "INSERT INTO files (id, user_id, item_id, role, pos, name) VALUES ('f', ?, ?, 'thumb', 0, 'forgotten.png')",
    )
    .run(ownerId(), id)
  trashItem(ownerId(), id)
  deletedDaysAgo(id, 100)
  db().close()

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('KOTHAI_')))
  const server = spawn(process.execPath, ['apps/server/index.ts'], {
    env: { ...env, KOTHAI_DATA_DIR: dir, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const gone = new Promise(resolve => server.on('exit', resolve))
  let out = ''
  await new Promise<void>(resolve => {
    const hear = (c: Buffer) => {
      out += c
      if (out.includes('running at')) resolve()
    }
    server.stdout.on('data', hear)
    server.stderr.on('data', hear)
    server.on('exit', () => resolve())
  })
  server.kill()
  await gone
  assert.match(out, /running at/)
  assert.doesNotMatch(out, /could not/)
  assert.equal(existsSync(picture), false)
  openLibrary(file)
  assert.deepEqual([row(id)?.title, row(id)?.trashed], ['', 0], 'its marker is there for other devices')
  db().close()
})

test('another user can neither trash, restore nor empty it', async () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', '9999')")
  const { id } = save({ thumb: put('mine.png') })
  assert.equal(trashItem('other', id), false)
  assert.ok(getItem(u, id))
  trashItem(u, id)
  assert.equal(untrashItem('other', id), false)
  assert.equal(restoreItem('other', id), null)
  assert.deepEqual(listTrash('other'), [])
  assert.equal(await emptyTrash('other', NOW()), 0)
  assert.equal(await removeItem('other', id), false)
  assert.deepEqual(trashed(), [id])
  assert.ok(onDisk('mine.png'))
})
