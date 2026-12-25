// Declutter over the API: a pile dealt as cards, decided and undone, and the
// request that says an item was opened.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { getItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

// An undo asks which models are on. None is.
await initProvider({}, { load: () => provider() })

beforeEach(() => library.fresh())

const old = (category = 'Food') => library.save({ category, thumb: 'a.png', createdAt: '2020-01-01T00:00:00.000Z' }).id
const openedAt = (id: string) => db().prepare('SELECT opened_at FROM items WHERE id = ?').get(id)?.opened_at
const pile = async (query = '') => (await call('GET', `/api/v1/declutter${query}`)).body.pile

test('a pile is dealt as the cards the board shows', async () => {
  old()
  const board = records((await call('GET', '/api/v1/items')).body.items)
  assert.deepEqual(await pile(), { topic: null, total: 1, items: board })
})

test('with nothing old there is no pile', async () => {
  library.save()
  const r = await call('GET', '/api/v1/declutter')
  assert.deepEqual([r.status, r.body], [200, { pile: null }])
})

test('`after` leaves out the topic it names, and the pool when it is empty', async () => {
  for (let i = 0; i < 8; i++) old('Tea & cake')
  old('Cars')
  // Drawn at random, so asked more than once.
  for (let i = 0; i < 10; i++) {
    assert.equal(record(await pile(`?after=${encodeURIComponent('Tea & cake')}`)).topic, null)
    assert.equal(record(await pile('?after=')).topic, 'Tea & cake')
  }
})

test('a pile is decided and undone', async () => {
  const [keep, go] = [old(), old()]
  const body = { keep: [keep], letGo: [go, 'nobody'] }
  const r = await call('POST', '/api/v1/declutter', body)
  assert.deepEqual([r.status, r.body], [200, { kept: [keep], letGo: [go] }])
  assert.equal(await pile(), null)
  const back = await call('POST', '/api/v1/declutter/undo', body)
  assert.deepEqual([back.status, back.body], [200, { ok: true }])
  assert.equal(record(await pile()).total, 2)
})

test('more than 100 ids, or a list left out, is refused and changes nothing', async () => {
  const id = old()
  const ids = (n: number) => Array.from({ length: n }, () => id)
  const bad = [{ keep: ids(101), letGo: [] }, { keep: [], letGo: ids(101) }, { letGo: [id] }]
  for (const path of ['/api/v1/declutter', '/api/v1/declutter/undo'])
    for (const body of bad) assert.equal((await call('POST', path, body)).status, 400)
  assert.ok(getItem(library.u, id))
  assert.equal((await call('POST', '/api/v1/declutter', { keep: [], letGo: ids(100) })).status, 200)
})

test('opening an item records it and changes neither rev nor updatedAt', async () => {
  const { id } = library.save()
  const before = getItem(library.u, id)
  const r = await call('POST', `/api/v1/items/${id}/opened`)
  assert.deepEqual([r.status, r.body], [200, { ok: true, reading: false }])
  assert.ok(Math.abs(Date.now() - Date.parse(String(openedAt(id)))) < 60_000)
  assert.deepEqual(getItem(library.u, id), before)
})

test('fetching an item does not record it as opened', async () => {
  const { id } = library.save()
  assert.equal((await call('GET', `/api/v1/items/${id}`)).status, 200)
  assert.equal(openedAt(id), null)
})

test("opening an unknown item, one in the trash or another user's is a 404", async () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', '9999')")
  const [binned, theirs] = [library.save().id, library.save().id]
  trashItem(library.u, binned)
  db().prepare("UPDATE items SET user_id = 'other' WHERE id = ?").run(theirs)
  for (const id of ['nobody', binned, theirs]) {
    const r = await call('POST', `/api/v1/items/${id}/opened`)
    assert.deepEqual([r.status, r.body.error], [404, 'item not found'], id)
    if (id !== 'nobody') assert.equal(openedAt(id), null)
  }
})
