// Unit tests for apps/server/data/collections.ts — the Spaces store + membership logic.
// Runs against an isolated in-memory slate via _reset() (marks the module
// "loaded" so load() never touches the real data/ dir and persist() writes are
// ignored). All matching/backfill logic is pure, so no filesystem is needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
// Relative specifier → resolved against THIS file's location, not cwd.
import * as collections from '../../../apps/server/data/collections.ts'
import * as store from '../../../apps/server/data/notes.ts'
import type { CanvasDoc } from '../../../apps/server/lib/canvas.ts'

// get() answers null for an id it does not know — the contract the routes lean
// on, pinned by its own test below. Every other test here means "the space I
// just created", so it says so once here instead of re-testing the null path
// at twenty call sites.
function space(id: string) {
  const c = collections.get(id)
  assert.ok(c, `no space ${id} — it was created in this test and should still be there`)
  return c
}

// `covers` is assembled with `.filter(Boolean)`, which TypeScript does not read
// as a narrowing: the element type still admits an undefined the note store
// cannot produce. Clearing that here keeps the assertions below about
// membership and order, and still names the hole if one ever does appear.
function covered<T>(covers: (T | undefined)[]): T[] {
  return covers.map((c, i) => {
    assert.ok(c, `cover ${i} resolved to nothing`)
    return c
  })
}

test('manual collection: add/remove items, newest-first, removal sticks', async () => {
  collections._reset()
  const c = await collections.create({ name: 'Reads' }) // no tags → manual
  assert.equal(c.tags.length, 0)
  await collections.addItem(c.id, 'n1')
  await collections.addItem(c.id, 'n2')
  let got = space(c.id)
  assert.deepEqual(got.itemIds, ['n2', 'n1']) // newest-first
  assert.equal(got.count, 2)
  await collections.removeItem(c.id, 'n1')
  got = space(c.id)
  assert.deepEqual(got.itemIds, ['n2'])
  assert.deepEqual(got.removedIds, ['n1'])
})

test('smart collection backfills existing tag matches (match ANY, case-insensitive)', async () => {
  collections._reset()
  const notes = [
    { id: 'a', tags: ['Recipe', 'dinner'] },
    { id: 'b', tags: ['travel'] },
    { id: 'c', tags: ['cooking'] },
  ]
  const c = await collections.create({ name: 'Food', tags: ['recipe', 'cooking'] }, notes)
  assert.deepEqual(new Set(c.itemIds), new Set(['a', 'c']))
  assert.equal(c.count, 2)
})

test('autoAdd fills matching smart collections and respects removedIds', async () => {
  collections._reset()
  const smart = await collections.create({ name: 'Food', tags: ['recipe'] })
  const manual = await collections.create({ name: 'Misc' })
  await collections.autoAdd('x', ['recipe', 'quick'])
  assert.deepEqual(space(smart.id).itemIds, ['x'])
  assert.deepEqual(space(manual.id).itemIds, []) // no rule → no auto-add
  // hand-remove, then a re-import with the same tag must NOT boomerang back
  await collections.removeItem(smart.id, 'x')
  await collections.autoAdd('x', ['recipe'])
  assert.deepEqual(space(smart.id).itemIds, [])
})

test('editing tags backfills additively; never retroactively removes', async () => {
  collections._reset()
  const notes = [
    { id: 'a', tags: ['recipe'] },
    { id: 'b', tags: ['travel'] },
  ]
  const c = await collections.create({ name: 'Food', tags: ['recipe'] }, notes)
  assert.deepEqual(c.itemIds, ['a'])
  const widened = await collections.update(c.id, { tags: ['recipe', 'travel'] }, notes)
  assert.ok(widened)
  assert.deepEqual(new Set(widened.itemIds), new Set(['a', 'b']))
  const narrowed = await collections.update(c.id, { tags: ['nonsense'] }, notes)
  assert.ok(narrowed)
  assert.deepEqual(new Set(narrowed.itemIds), new Set(['a', 'b'])) // additive only
})

test('deleteItemEverywhere purges an id from itemIds and removedIds', async () => {
  collections._reset()
  const c1 = await collections.create({ name: 'A' })
  const c2 = await collections.create({ name: 'B' })
  await collections.addItem(c1.id, 'z')
  await collections.addItem(c2.id, 'z')
  await collections.removeItem(c2.id, 'z') // z now in c2.removedIds
  await collections.deleteItemEverywhere('z')
  assert.deepEqual(space(c1.id).itemIds, [])
  assert.deepEqual(space(c2.id).removedIds, [])
})

test('collection operations never mutate the caller-provided notes', async () => {
  collections._reset()
  const notes = [{ id: 'a', tags: ['recipe'] }]
  const snapshot = JSON.stringify(notes)
  await collections.create({ name: 'Food', tags: ['recipe'] }, notes)
  assert.equal(JSON.stringify(notes), snapshot)
})

test('update/addItem/removeItem return null for a missing collection', async () => {
  collections._reset()
  assert.equal(await collections.update('nope', { name: 'x' }, []), null)
  assert.equal(await collections.addItem('nope', 'i'), null)
  assert.equal(await collections.removeItem('nope', 'i'), null)
})

test('smart matching agrees on spaces vs hyphens (shared normalizer)', async () => {
  collections._reset()
  const notes = [{ id: 'a', tags: ['Machine Learning'] }] // note stored with a space
  const c = await collections.create({ name: 'ML', tags: ['machine-learning'] }, notes)
  assert.deepEqual(c.itemIds, ['a']) // must match despite space vs hyphen
})

test('all() resolves cover notes for the first members', async () => {
  store._reset()
  collections._reset()
  const n1 = await store.addNote({ type: 'video', url: 'https://x/1', thumb: '/uploads/a.jpg' })
  const n2 = await store.addNote({ type: 'link', content: 'b' })
  const c = await collections.create({ name: 'Trip' })
  await collections.addItem(c.id, n1.id)
  await collections.addItem(c.id, n2.id)
  const listed = collections.all().find(x => x.id === c.id)
  assert.ok(listed)
  const covers = covered(listed.covers)
  assert.equal(covers.length, 2)
  assert.equal(covers[0].id, n2.id, 'newest membership first, same as itemIds')
  assert.ok(!('embedding' in covers[0]))
})

test('addItem/removeItem/update return covers directly, not just count', async () => {
  store._reset()
  collections._reset()
  const n1 = await store.addNote({ type: 'video', url: 'https://x/1', thumb: '/uploads/a.jpg' })
  const n2 = await store.addNote({ type: 'link', content: 'b' })
  const c = await collections.create({ name: 'Trip' })

  const afterAdd = await collections.addItem(c.id, n1.id)
  assert.ok(afterAdd)
  assert.ok(Array.isArray(afterAdd.covers), 'addItem response carries a covers array')
  assert.equal(afterAdd.covers.length, 1)
  assert.equal(covered(afterAdd.covers)[0].id, n1.id)

  const afterAdd2 = await collections.addItem(c.id, n2.id)
  assert.ok(afterAdd2)
  assert.equal(afterAdd2.covers.length, 2)
  assert.equal(covered(afterAdd2.covers)[0].id, n2.id, 'newest membership first')

  const afterUpdate = await collections.update(c.id, { name: 'Trip 2' }, [])
  assert.ok(afterUpdate)
  assert.ok(Array.isArray(afterUpdate.covers), 'update response carries a covers array')
  assert.equal(afterUpdate.covers.length, 2)

  const afterRemove = await collections.removeItem(c.id, n2.id)
  assert.ok(afterRemove)
  assert.ok(Array.isArray(afterRemove.covers), 'removeItem response carries a covers array')
  assert.equal(afterRemove.covers.length, 1)
  assert.equal(covered(afterRemove.covers)[0].id, n1.id)
})

test('create() with a backfilled smart rule returns covers directly, not just count', async () => {
  store._reset()
  collections._reset()
  const n1 = await store.addNote({ type: 'video', url: 'https://x/1', thumb: '/uploads/a.jpg', tags: ['vacation'] })
  const n2 = await store.addNote({ type: 'link', content: 'b', tags: ['vacation'] })
  const c = await collections.create({ name: 'Vacation', tags: ['vacation'] }, store.allNotes())
  assert.equal(c.itemIds.length, 2, 'backfill populated membership at creation time')
  assert.ok(Array.isArray(c.covers), 'create response carries a covers array')
  assert.equal(c.covers.length, 2)
  assert.deepEqual(new Set(covered(c.covers).map(n => n.id)), new Set([n1.id, n2.id]))
})

// --- addItems: the batched form used by bulk import ------------------------

test('addItems: same semantics as addItem in a loop — dedup, order, removedIds cleared', async () => {
  collections._reset()
  const batched = await collections.create({ name: 'Batched' })
  await collections.addItems(batched.id, ['n1', 'n2', 'n3'])

  const looped = await collections.create({ name: 'Looped' })
  for (const id of ['n1', 'n2', 'n3']) await collections.addItem(looped.id, id)

  assert.deepEqual(space(batched.id).itemIds, space(looped.id).itemIds)
  assert.deepEqual(space(batched.id).itemIds, ['n3', 'n2', 'n1']) // newest-first, as unshift gives
})

test('addItems: an id already present is not duplicated, and a hand-removed id is un-removed', async () => {
  collections._reset()
  const c = await collections.create({ name: 'Reads' })
  await collections.addItems(c.id, ['n1', 'n2'])
  await collections.removeItem(c.id, 'n1')
  assert.deepEqual(space(c.id).removedIds, ['n1'])

  await collections.addItems(c.id, ['n1', 'n2', 'n2'])
  const got = space(c.id)
  assert.deepEqual(got.itemIds.slice().sort(), ['n1', 'n2'], 'no duplicates from a repeated id')
  assert.deepEqual(got.removedIds, [], 'attach() clears removedIds, same as addItem')
})

test('addItems: an unknown collection id returns null rather than throwing', async () => {
  collections._reset()
  assert.equal(await collections.addItems('nope', ['n1']), null)
})

test('addItems: an empty batch is a no-op', async () => {
  collections._reset()
  const c = await collections.create({ name: 'Reads' })
  await collections.addItems(c.id, [])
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

test('update stores a canvas doc and null clears it', async () => {
  collections._reset()
  const c = await collections.create({ name: 'Board' })
  await collections.update(c.id, { canvas: canvasFor('n1') })
  assert.deepEqual(space(c.id).canvas, canvasFor('n1'))
  await collections.update(c.id, { name: 'Renamed' }) // untouched by other patches
  assert.deepEqual(space(c.id).canvas, canvasFor('n1'))
  await collections.update(c.id, { canvas: null })
  assert.equal('canvas' in space(c.id), false)
})

test('removeItem prunes the card and its lines from the canvas', async () => {
  collections._reset()
  const c = await collections.create({ name: 'Board' })
  await collections.addItem(c.id, 'a')
  await collections.update(c.id, { canvas: canvasFor('a') })
  await collections.removeItem(c.id, 'a')
  assert.deepEqual(space(c.id).canvas, {
    nodes: [{ id: 'n1', type: 'text', text: 'keep me', x: 300, y: 0, width: 220, height: 60 }],
    edges: [],
  })
})

test('deleteItemEverywhere prunes canvases in every collection that drew the item', async () => {
  collections._reset()
  const c1 = await collections.create({ name: 'One' })
  const c2 = await collections.create({ name: 'Two' })
  await collections.addItem(c1.id, 'a')
  await collections.update(c1.id, { canvas: canvasFor('a') })
  await collections.update(c2.id, { canvas: canvasFor('a') }) // drawn but never a member
  await collections.deleteItemEverywhere('a')
  assert.deepEqual(space(c1.id).itemIds, [])
  const canvas1 = space(c1.id).canvas
  const canvas2 = space(c2.id).canvas
  assert.ok(canvas1)
  assert.ok(canvas2)
  assert.equal(canvas1.nodes.length, 1)
  assert.equal(canvas2.nodes.length, 1)
})

test('a space made under another keeps its parent; null lifts it to the top level', async () => {
  collections._reset()
  const travel = await collections.create({ name: 'Travel' })
  const japan = await collections.create({ name: 'Japan', parentId: travel.id })
  assert.equal(space(japan.id).parentId, travel.id)
  await collections.update(japan.id, { parentId: null })
  assert.equal(space(japan.id).parentId, undefined)
  await collections.update(japan.id, { parentId: travel.id })
  assert.equal(space(japan.id).parentId, travel.id)
})

test('removing a space lifts its sub-spaces to its own parent; grandchildren stay put', async () => {
  collections._reset()
  const travel = await collections.create({ name: 'Travel' })
  const asia = await collections.create({ name: 'Asia', parentId: travel.id })
  const japan = await collections.create({ name: 'Japan', parentId: asia.id })
  const tokyo = await collections.create({ name: 'Tokyo', parentId: japan.id })
  assert.equal(await collections.remove(asia.id), true)
  assert.equal(space(japan.id).parentId, travel.id)
  assert.equal(space(tokyo.id).parentId, japan.id)
  await collections.remove(travel.id)
  assert.equal(space(japan.id).parentId, undefined, 'a top-level parent leaves its children at the top level')
})

// Lifted to a grandparent rather than to the top level: an absent parentId
// would pass this test both before parentId existed and with the row unwritten.
test('the lift on remove is written to the database, not only held in memory', async () => {
  collections._reset()
  const travel = await collections.create({ name: 'Travel' })
  const asia = await collections.create({ name: 'Asia', parentId: travel.id })
  const japan = await collections.create({ name: 'Japan', parentId: asia.id })
  await collections.remove(asia.id)
  await collections.load({ reload: true })
  assert.equal(space(japan.id).parentId, travel.id)
})

test('spacesRevState moves on every mutation and a read does not', async () => {
  collections._reset()
  const at = () => collections.spacesRevState()
  const r0 = at()
  collections.all()
  assert.equal(at(), r0, 'a read never bumps')
  const c = await collections.create({ name: 'A' })
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['update', () => collections.update(c.id, { name: 'B' })],
    ['addItem', () => collections.addItem(c.id, 'n1')],
    ['addItems', () => collections.addItems(c.id, ['n2'])],
    ['removeItem', () => collections.removeItem(c.id, 'n1')],
    [
      'autoAdd',
      async () => {
        await collections.update(c.id, { tags: ['t'] })
        return collections.autoAdd('n3', ['t'])
      },
    ],
    ['deleteItemEverywhere', () => collections.deleteItemEverywhere('n3')],
    ['remove', () => collections.remove(c.id)],
    ['clearAll', () => collections.clearAll()],
  ]
  let last = at()
  assert.ok(last > r0, 'create bumps')
  for (const [name, run] of steps) {
    await run()
    assert.ok(at() > last, `${name} bumps`)
    last = at()
  }
})
