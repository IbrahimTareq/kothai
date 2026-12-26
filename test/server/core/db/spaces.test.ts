// Spaces on the new database: membership, smart rules, nesting and the canvas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'
import { addItem as addToLibrary, setTags, type NewItem } from '../../../../apps/server/core/db/items.ts'
import { setThumb } from '../../../../apps/server/core/db/files.ts'
import * as spaces from '../../../../apps/server/core/db/spaces.ts'
import type { CanvasDoc } from '@kothai/api'

let u = ''
// Membership refers to real items, so the ids these tests file are items first.
function fresh(...ids: string[]) {
  _useMemoryDb()
  u = ownerId()
  for (const id of ids) item({ id })
}
const item = (more: Partial<NewItem> & { thumb?: string } = {}) => {
  const { thumb, ...rest } = more
  const it = addToLibrary(u, { type: 'link', url: `https://x/${rest.id ?? Math.random()}`, title: 't', ...rest })
  if (thumb) setThumb(u, it.id, { name: thumb, ratio: 1 })
  return it
}

function space(id: string) {
  const c = spaces.get(u, id)
  assert.ok(c, `no space ${id}`)
  return c
}

test('manual collection: add/remove items, newest-first, removal sticks', () => {
  fresh('n1', 'n2')
  const c = spaces.create(u, { name: 'Reads' }) // no tags → manual
  assert.equal(c.tags.length, 0)
  spaces.addItems(u, c.id, ['n1'])
  spaces.addItems(u, c.id, ['n2'])
  let got = space(c.id)
  assert.deepEqual(got.itemIds, ['n2', 'n1']) // newest-first
  assert.equal(got.count, 2)
  spaces.removeItem(u, c.id, 'n1')
  got = space(c.id)
  assert.deepEqual(got.itemIds, ['n2'])
  assert.deepEqual(got.removedIds, ['n1'])
})

test('smart collection backfills existing tag matches (match ANY, case-insensitive)', () => {
  fresh()
  item({ id: 'a', tags: ['Recipe', 'dinner'] })
  item({ id: 'b', tags: ['travel'] })
  item({ id: 'c', tags: ['cooking'] })
  const c = spaces.create(u, { name: 'Food', tags: ['recipe', 'cooking'] })
  assert.deepEqual(new Set(c.itemIds), new Set(['a', 'c']))
  assert.equal(c.count, 2)
})

test('autoAdd fills matching smart collections and respects removedIds', () => {
  fresh('x')
  const smart = spaces.create(u, { name: 'Food', tags: ['recipe'] })
  const manual = spaces.create(u, { name: 'Misc' })
  spaces.autoAdd(u, 'x', ['recipe', 'quick'])
  assert.deepEqual(space(smart.id).itemIds, ['x'])
  assert.deepEqual(space(manual.id).itemIds, []) // no rule → no auto-add
  // hand-remove, then a re-import with the same tag must NOT boomerang back
  spaces.removeItem(u, smart.id, 'x')
  spaces.autoAdd(u, 'x', ['recipe'])
  assert.deepEqual(space(smart.id).itemIds, [])
})

test('editing tags backfills additively; never retroactively removes', () => {
  fresh()
  item({ id: 'a', tags: ['recipe'] })
  item({ id: 'b', tags: ['travel'] })
  const c = spaces.create(u, { name: 'Food', tags: ['recipe'] })
  assert.deepEqual(c.itemIds, ['a'])
  const widened = spaces.update(u, c.id, { tags: ['recipe', 'travel'] })
  assert.ok(widened)
  assert.deepEqual(new Set(widened.itemIds), new Set(['a', 'b']))
  const narrowed = spaces.update(u, c.id, { tags: ['nonsense'] })
  assert.ok(narrowed)
  assert.deepEqual(new Set(narrowed.itemIds), new Set(['a', 'b'])) // additive only
})

test('forgetItem drops a deleted item from every space, removed or not', () => {
  fresh('z')
  const c1 = spaces.create(u, { name: 'A' })
  const c2 = spaces.create(u, { name: 'B' })
  spaces.addItems(u, c1.id, ['z'])
  spaces.addItems(u, c2.id, ['z'])
  spaces.removeItem(u, c2.id, 'z') // z now in c2.removedIds
  spaces.forgetItem(u, 'z')
  assert.deepEqual(space(c1.id).itemIds, [])
  assert.deepEqual(space(c2.id).removedIds, [])
})

test('update/addItems/removeItem return null for a missing collection', () => {
  fresh()
  assert.equal(spaces.update(u, 'nope', { name: 'x' }), null)
  assert.equal(spaces.addItems(u, 'nope', ['i']), null)
  assert.equal(spaces.removeItem(u, 'nope', 'i'), null)
})

test('smart matching agrees on spaces vs hyphens (shared normalizer)', () => {
  fresh()
  item({ id: 'a', tags: ['Machine Learning'] }) // stored with a space, as an import keeps it
  const c = spaces.create(u, { name: 'ML', tags: ['machine-learning'] })
  assert.deepEqual(c.itemIds, ['a']) // must match despite space vs hyphen
})

test('all() resolves cover notes for the first members', () => {
  fresh()
  const n1 = item({ type: 'video', thumb: 'a.jpg' })
  const n2 = item({})
  const c = spaces.create(u, { name: 'Trip' })
  spaces.addItems(u, c.id, [n1.id])
  spaces.addItems(u, c.id, [n2.id])
  const listed = spaces.all(u).find(x => x.id === c.id)
  assert.ok(listed)
  const covers = listed.covers
  assert.equal(covers.length, 2)
  assert.equal(covers[0].id, n2.id, 'newest membership first, same as itemIds')
})

test('addItems/removeItem/update return covers directly, not just count', () => {
  fresh()
  const n1 = item({ type: 'video', thumb: 'a.jpg' })
  const n2 = item({})
  const c = spaces.create(u, { name: 'Trip' })

  const afterAdd = spaces.addItems(u, c.id, [n1.id])
  assert.ok(afterAdd)
  assert.ok(Array.isArray(afterAdd.covers), 'addItems response carries a covers array')
  assert.equal(afterAdd.covers.length, 1)
  assert.equal(afterAdd.covers[0].id, n1.id)

  const afterAdd2 = spaces.addItems(u, c.id, [n2.id])
  assert.ok(afterAdd2)
  assert.equal(afterAdd2.covers.length, 2)
  assert.equal(afterAdd2.covers[0].id, n2.id, 'newest membership first')

  const afterUpdate = spaces.update(u, c.id, { name: 'Trip 2' })
  assert.ok(afterUpdate)
  assert.ok(Array.isArray(afterUpdate.covers), 'update response carries a covers array')
  assert.equal(afterUpdate.covers.length, 2)

  const afterRemove = spaces.removeItem(u, c.id, n2.id)
  assert.ok(afterRemove)
  assert.ok(Array.isArray(afterRemove.covers), 'removeItem response carries a covers array')
  assert.equal(afterRemove.covers.length, 1)
  assert.equal(afterRemove.covers[0].id, n1.id)
})

test('create() with a backfilled smart rule returns covers directly, not just count', () => {
  fresh()
  const n1 = item({ type: 'video', thumb: 'a.jpg', tags: ['vacation'] })
  const n2 = item({ tags: ['vacation'] })
  const c = spaces.create(u, { name: 'Vacation', tags: ['vacation'] })
  assert.equal(c.itemIds.length, 2, 'backfill populated membership at creation time')
  assert.ok(Array.isArray(c.covers), 'create response carries a covers array')
  assert.equal(c.covers.length, 2)
  assert.deepEqual(new Set(c.covers.map(n => n.id)), new Set([n1.id, n2.id]))
})

// --- addItems: the batched form used by bulk import ------------------------

test('addItems: same semantics at once as one at a time — dedup, order, removedIds cleared', () => {
  fresh('n1', 'n2', 'n3')
  const batched = spaces.create(u, { name: 'Batched' })
  spaces.addItems(u, batched.id, ['n1', 'n2', 'n3'])

  const looped = spaces.create(u, { name: 'Looped' })
  for (const id of ['n1', 'n2', 'n3']) spaces.addItems(u, looped.id, [id])

  assert.deepEqual(space(batched.id).itemIds, space(looped.id).itemIds)
  assert.deepEqual(space(batched.id).itemIds, ['n3', 'n2', 'n1']) // newest-first, as unshift gives
})

test('addItems: an id already present is not duplicated, and a hand-removed id is un-removed', () => {
  fresh('n1', 'n2')
  const c = spaces.create(u, { name: 'Reads' })
  spaces.addItems(u, c.id, ['n1', 'n2'])
  spaces.removeItem(u, c.id, 'n1')
  assert.deepEqual(space(c.id).removedIds, ['n1'])

  spaces.addItems(u, c.id, ['n1', 'n2', 'n2'])
  const got = space(c.id)
  assert.deepEqual(got.itemIds.slice().sort(), ['n1', 'n2'], 'no duplicates from a repeated id')
  assert.deepEqual(got.removedIds, [], 'attach() clears removedIds, same as addItem')
})

test('addItems: an unknown collection id returns null rather than throwing', () => {
  fresh()
  assert.equal(spaces.addItems(u, 'nope', ['n1']), null)
})

test('addItems: an empty batch is a no-op', () => {
  fresh()
  const c = spaces.create(u, { name: 'Reads' })
  spaces.addItems(u, c.id, [])
  assert.deepEqual(space(c.id).itemIds, [])
})

// The return annotation is what pins `type` to the 'item' | 'text' | 'group'
// discriminant: an unannotated object literal widens it to string, and a
// CanvasDoc built out of those nodes is then unassignable.
const canvasFor = (itemId: string): CanvasDoc => ({
  nodes: [
    { id: `item:${itemId}`, type: 'item', itemId, x: 0, y: 0, width: 220, height: 100 },
    { id: 'n1', type: 'text', text: 'keep me', x: 300, y: 0, width: 220, height: 60 },
  ],
  edges: [{ id: 'e1', fromNode: `item:${itemId}`, toNode: 'n1' }],
})

test('update stores a canvas doc and null clears it', () => {
  fresh()
  const c = spaces.create(u, { name: 'Board' })
  spaces.update(u, c.id, { canvas: canvasFor('n1') })
  assert.deepEqual(space(c.id).canvas, canvasFor('n1'))
  spaces.update(u, c.id, { name: 'Renamed' }) // untouched by other patches
  assert.deepEqual(space(c.id).canvas, canvasFor('n1'))
  spaces.update(u, c.id, { canvas: null })
  assert.equal('canvas' in space(c.id), false)
})

test('removeItem prunes the card and its lines from the canvas', () => {
  fresh('a')
  const c = spaces.create(u, { name: 'Board' })
  spaces.addItems(u, c.id, ['a'])
  spaces.update(u, c.id, { canvas: canvasFor('a') })
  spaces.removeItem(u, c.id, 'a')
  assert.deepEqual(space(c.id).canvas, {
    nodes: [{ id: 'n1', type: 'text', text: 'keep me', x: 300, y: 0, width: 220, height: 60 }],
    edges: [],
  })
})

test('forgetItem prunes canvases in every collection that drew the item', () => {
  fresh('a')
  const c1 = spaces.create(u, { name: 'One' })
  const c2 = spaces.create(u, { name: 'Two' })
  spaces.addItems(u, c1.id, ['a'])
  spaces.update(u, c1.id, { canvas: canvasFor('a') })
  spaces.update(u, c2.id, { canvas: canvasFor('a') }) // drawn but never a member
  spaces.forgetItem(u, 'a')
  assert.deepEqual(space(c1.id).itemIds, [])
  const canvas1 = space(c1.id).canvas
  const canvas2 = space(c2.id).canvas
  assert.ok(canvas1)
  assert.ok(canvas2)
  assert.equal(canvas1.nodes.length, 1)
  assert.equal(canvas2.nodes.length, 1)
})

test('a space made under another keeps its parent; null lifts it to the top level', () => {
  fresh()
  const travel = spaces.create(u, { name: 'Travel' })
  const japan = spaces.create(u, { name: 'Japan', parentId: travel.id })
  assert.equal(space(japan.id).parentId, travel.id)
  spaces.update(u, japan.id, { parentId: null })
  assert.equal(space(japan.id).parentId, undefined)
  spaces.update(u, japan.id, { parentId: travel.id })
  assert.equal(space(japan.id).parentId, travel.id)
})

test('removing a space lifts its sub-spaces to its own parent; grandchildren stay put', () => {
  fresh()
  const travel = spaces.create(u, { name: 'Travel' })
  const asia = spaces.create(u, { name: 'Asia', parentId: travel.id })
  const japan = spaces.create(u, { name: 'Japan', parentId: asia.id })
  const tokyo = spaces.create(u, { name: 'Tokyo', parentId: japan.id })
  assert.equal(spaces.remove(u, asia.id), true)
  assert.equal(space(japan.id).parentId, travel.id)
  assert.equal(space(tokyo.id).parentId, japan.id)
  spaces.remove(u, travel.id)
  assert.equal(space(japan.id).parentId, undefined, 'a top-level parent leaves its children at the top level')
})

test('spacesRev moves on every change and a read does not', () => {
  fresh('n1', 'n2', 'n3')
  const at = () => spaces.spacesRev(u)
  const r0 = at()
  spaces.all(u)
  assert.equal(at(), r0, 'a read never bumps')
  const c = spaces.create(u, { name: 'A', tags: ['t'] })
  let last = at()
  assert.ok(last > r0, 'create bumps')
  const steps: [string, () => unknown][] = [
    ['update', () => spaces.update(u, c.id, { name: 'B' })],
    ['addItem', () => spaces.addItems(u, c.id, ['n1'])],
    ['addItems', () => spaces.addItems(u, c.id, ['n2'])],
    ['removeItem', () => spaces.removeItem(u, c.id, 'n1')],
    ['autoAdd', () => spaces.autoAdd(u, 'n3', ['t'])],
    ['forgetItem', () => spaces.forgetItem(u, 'n3')],
    ['remove', () => spaces.remove(u, c.id)],
  ]
  for (const [name, run] of steps) {
    run()
    assert.ok(at() > last, `${name} bumps`)
    last = at()
  }
})

test('filing what is already filed changes nothing', () => {
  fresh('n1')
  const c = spaces.create(u, { name: 'A' })
  spaces.addItems(u, c.id, ['n1'])
  const at = spaces.spacesRev(u)
  spaces.addItems(u, c.id, ['n1'])
  assert.equal(spaces.spacesRev(u), at)
})

test('spaces list newest first', () => {
  fresh()
  const a = spaces.create(u, { name: 'A' })
  const b = spaces.create(u, { name: 'B' })
  assert.deepEqual(
    spaces.all(u).map(s => s.id),
    [b.id, a.id],
  )
})

test('another user sees and changes nothing', () => {
  fresh('n1')
  const c = spaces.create(u, { name: 'Mine', tags: ['t'] })
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', 'z')")
  assert.deepEqual(spaces.all('other'), [])
  assert.equal(spaces.get('other', c.id), null)
  assert.equal(spaces.update('other', c.id, { name: 'x' }), null)
  assert.equal(spaces.addItems('other', c.id, ['n1']), null)
  assert.equal(spaces.addItems('other', c.id, ['n1']), null)
  assert.equal(spaces.removeItem('other', c.id, 'n1'), null)
  assert.equal(spaces.remove('other', c.id), false)
  spaces.autoAdd('other', 'n1', ['t'])
  const theirs = spaces.create('other', { name: 'Theirs' })
  spaces.addItems('other', theirs.id, ['n1'])
  assert.deepEqual(spaces.get('other', theirs.id)?.itemIds, [], 'nor files another user’s item in their own space')
  assert.deepEqual(space(c.id).itemIds, [])
  assert.equal(space(c.id).name, 'Mine')
})

test('a space made by hand is not one Kothai adds to, until its switch is put on', () => {
  fresh()
  const made = spaces.create(u, { name: 'Trip' })
  assert.equal(made.auto, false)
  assert.equal(spaces.update(u, made.id, { auto: true })?.auto, true)
  const theirs = spaces.create(u, { name: 'Coffee', description: 'Beans and brewing.', auto: true })
  assert.deepEqual([theirs.auto, theirs.description], [true, 'Beans and brewing.'])
})

test('a rule gathers a tag however it is spelled', () => {
  fresh('n1', 'n2')
  setTags(u, 'n1', ['3d-printing'], { edited: false })
  const s = spaces.create(u, { name: 'Prints', tags: ['3dprinting'] })
  assert.deepEqual(spaces.get(u, s.id)?.itemIds, ['n1'])
  spaces.autoAdd(u, 'n2', ['3d-printing'])
  assert.deepEqual(spaces.get(u, s.id)?.itemIds, ['n2', 'n1'])
})
