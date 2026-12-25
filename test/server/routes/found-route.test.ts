// What was found in a save, on its card: listed with every card, taken off when
// it is wrong, and put back by Undo.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { liveFound, replaceFound } from '../../../apps/server/core/db/found.ts'
import type { NewFound } from '../../../apps/server/core/db/found.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

const place = (name: string, more: Partial<NewFound> = {}): NewFound => ({
  kind: 'place',
  name,
  city: 'Madinah',
  details: { what: 'fast food' },
  seenIn: 'caption',
  frameAt: null,
  frameFile: null,
  ...more,
})

let id = ''
beforeEach(() => {
  library.fresh()
  id = library.save({ title: 'Food near the Haram' }).id
  replaceFound(library.u, id, [place('Al Baik'), place('Kunafa Al Haram'), place('Nabidh', { kind: 'recipe' })])
  writeWords(library.u, id)
})

const idOf = (name: string) => liveFound(id).find(f => f.name === name)?.id
const names = (item: unknown) => records(record(item).found).map(f => f.name)
const searched = () =>
  db()
    .prepare("SELECT text FROM passages WHERE item_id = ? AND kind = 'found' ORDER BY pos")
    .all(id)
    .map(r => String(r.text).split(' — ')[0])

test('a card on the board carries its finds, in the order the post gives them', async () => {
  const { body } = await call('GET', '/api/v1/items')
  const [card] = records(body.items)
  assert.deepEqual(names(card), ['Al Baik', 'Kunafa Al Haram', 'Nabidh'])
  // What the card draws and no more: where it was seen is the server's business.
  assert.deepEqual(records(card.found)[0], {
    id: idOf('Al Baik'),
    kind: 'place',
    name: 'Al Baik',
    city: 'Madinah',
    details: { what: 'fast food' },
  })
})

test('a removed find leaves the card and search, and stays away when the save is read again', async () => {
  const gone = idOf('Al Baik')
  const { status, body } = await call('DELETE', `/api/v1/items/${id}/found/${gone}`)
  assert.equal(status, 200)
  assert.deepEqual(names(body.item), ['Kunafa Al Haram', 'Nabidh'])
  assert.deepEqual(searched(), ['Place: Kunafa Al Haram', 'Recipe: Nabidh'])
  assert.deepEqual(library.indexed('baik'), [])
  replaceFound(library.u, id, [place('AL BAIK'), place('Quba Mosque')])
  assert.deepEqual(
    liveFound(id).map(f => f.name),
    ['Quba Mosque'],
  )
})

test('Undo puts it back in its place, searchable, with its meaning to be read again', async () => {
  const gone = idOf('Al Baik')
  await call('DELETE', `/api/v1/items/${id}/found/${gone}`)
  db().exec('DELETE FROM jobs')
  const { status, body } = await call('POST', `/api/v1/items/${id}/found/${gone}/restore`)
  assert.equal(status, 200)
  assert.deepEqual(names(body.item), ['Al Baik', 'Kunafa Al Haram', 'Nabidh'])
  assert.deepEqual(library.indexed('baik'), [id])
  assert.deepEqual(
    library.jobs().map(j => [j.kind, j.reason]),
    [['index', 'tag-edit']],
  )
})

test('asked twice, as after a lost answer, it says the same', async () => {
  const gone = idOf('Al Baik')
  await call('DELETE', `/api/v1/items/${id}/found/${gone}`)
  const again = await call('DELETE', `/api/v1/items/${id}/found/${gone}`)
  assert.deepEqual([again.status, names(again.body.item)], [200, ['Kunafa Al Haram', 'Nabidh']])
})

test('nothing is taken through another save, from the trash, or by an id that is none', async () => {
  const gone = idOf('Al Baik')
  const other = library.save()
  for (const path of [`${other.id}/found/${gone}`, `${id}/found/999999`, `${id}/found/x`, `nope/found/${gone}`])
    assert.equal((await call('DELETE', `/api/v1/items/${path}`)).status, 404, path)
  trashItem(library.u, id)
  assert.equal((await call('DELETE', `/api/v1/items/${id}/found/${gone}`)).status, 404)
  assert.equal(liveFound(id).length, 3)
})

test('put back after the save was read again, it takes a place of its own', async () => {
  const gone = idOf('Al Baik')
  await call('DELETE', `/api/v1/items/${id}/found/${gone}`)
  replaceFound(library.u, id, [place('Quba Mosque'), place('Tibah Coffee')])
  const { body } = await call('POST', `/api/v1/items/${id}/found/${gone}/restore`)
  assert.deepEqual(names(body.item), ['Quba Mosque', 'Tibah Coffee', 'Al Baik'])
  const places = liveFound(id).map(f => f.pos)
  assert.equal(new Set(places).size, 3)
})

test('a save no model has read says so, and is read when asked: its slides as they are, a reel fetched first', async () => {
  let vision = false
  await initProvider({}, { load: () => provider({ roleEnabled: () => vision, rerank: async () => [1] }) })
  const jobs = () => library.jobs().map(j => [j.kind, j.reason])
  const deck = library.save({ url: 'https://www.instagram.com/p/DYUNymcknjE/', slides: ['a.jpg', 'b.jpg'] }).id
  const reel = library.save({ url: 'https://www.instagram.com/reel/DYUNymcknjE/', thumb: 'c.jpg' }).id
  assert.equal(record((await call('GET', `/api/v1/items/${deck}`)).body.item).unread, true)
  assert.equal(record((await call('GET', `/api/v1/items/${id}`)).body.item).unread, false, 'it has no pictures')

  assert.equal((await call('POST', `/api/v1/items/${deck}/look`, {})).body.code, 'vision_off')
  assert.deepEqual(jobs(), [])
  vision = true
  assert.equal((await call('POST', `/api/v1/items/${deck}/look`, {})).status, 200)
  await call('POST', `/api/v1/items/${reel}/look`, {})
  assert.deepEqual(jobs(), [
    ['extract', 'save'],
    ['fetch', 'save'],
  ])
})

test('a film’s poster leaves as an address', async () => {
  replaceFound(library.u, id, [place('Fences', { kind: 'film', city: null, details: { poster: 'f1' } })])
  const { found } = record((await call('GET', `/api/v1/items/${id}`)).body.item)
  assert.deepEqual((found as { details: object }[])[0].details, { poster: '/api/v1/files/f1' })
})

test('opening an old save says it is being read, and opening it again does not', async () => {
  await initProvider({}, { load: () => provider({ roleEnabled: () => true }) })
  const reel = library.save({ url: 'https://www.instagram.com/reel/DYUNymcknjE/', thumb: 'c.jpg' }).id
  const open = async () => (await call('POST', `/api/v1/items/${reel}/opened`, {})).body.reading
  assert.deepEqual([await open(), await open()], [true, false])
  assert.deepEqual(
    library.jobs().map(j => [j.kind, j.reason]),
    [['extract', 'opened']],
  )
  assert.equal(record((await call('GET', `/api/v1/items/${reel}`)).body.item).pending, true)
})
