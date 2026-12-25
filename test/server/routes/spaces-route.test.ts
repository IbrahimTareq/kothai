// POST/PATCH /api/v1/spaces — a space's description and where it sits. The
// body is whatever the client posted, so the route owns trimming, the length
// cap, and what clearing the field means.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { call } from '../../helpers/call.ts'
import { mockReq, mockRes, record, records } from '../../helpers/http.ts'

import { fresh, save, u } from '../../helpers/library.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'
const { handleCreateSpace, handleUpdateSpace } = await import('../../../apps/server/routes/spaces.ts')

async function create(body: Record<string, unknown>) {
  const { res, sent } = mockRes()
  await handleCreateSpace(me(), mockReq({ method: 'POST', body: JSON.stringify(body) }), res)
  return sent
}

async function patch(id: string, body: Record<string, unknown>) {
  const { res, sent } = mockRes()
  await handleUpdateSpace(me(), mockReq({ method: 'PATCH', body: JSON.stringify(body) }), res, id)
  return sent
}

test('sets a trimmed, capped description and clears it when emptied', async () => {
  fresh()
  const { id } = spaces.create(u, { name: 'Trip' })

  assert.equal((await patch(id, { description: '  Places for March  ' })).code, 200)
  assert.equal(spaces.get(u, id)?.description, 'Places for March')

  await patch(id, { description: 'x'.repeat(1000) })
  assert.equal(spaces.get(u, id)?.description?.length, 500)

  // Blank is how the client clears it, rather than storing ''.
  assert.equal((await patch(id, { description: '   ' })).code, 200)
  assert.equal(spaces.get(u, id)?.description, undefined)
})

test('a description alone is an update, not "nothing to update"', async () => {
  fresh()
  const { id } = spaces.create(u, { name: 'Trip' })
  const sent = await patch(id, { description: 'why' })
  assert.equal(sent.code, 200)
  assert.equal(spaces.get(u, id)?.name, 'Trip')
})

test('a space can be made inside another, and lifted back to the top level', async () => {
  fresh()
  const travel = spaces.create(u, { name: 'Travel' })
  const made = await create({ name: 'Japan', parentId: travel.id })
  assert.equal(made.code, 200)
  const id = String(records([made.json().space])[0].id)
  assert.equal(spaces.get(u, id)?.parentId, travel.id)
  assert.equal((await patch(id, { parentId: null })).code, 200)
  assert.equal(spaces.get(u, id)?.parentId, undefined)
})

// The name rides along so the request is a valid update without the parent:
// a bare { parentId } answered 400 "nothing to update" before parentId existed,
// and would have passed this test for the wrong reason.
test('a parent that is missing, not an id, or inside the space is refused', async () => {
  fresh()
  const travel = spaces.create(u, { name: 'Travel' })
  const asia = spaces.create(u, { name: 'Asia', parentId: travel.id })
  const japan = spaces.create(u, { name: 'Japan', parentId: asia.id })
  const bad: [string, unknown][] = [
    ['itself', travel.id],
    ['its grandchild', japan.id],
    ['a missing space', 'nope'],
    ['empty', ''],
  ]
  for (const [label, parentId] of bad) {
    assert.equal((await patch(travel.id, { name: 'Renamed', parentId })).code, 400, label)
  }
  assert.equal(spaces.get(u, travel.id)?.name, 'Travel', 'a refused move changes nothing else either')
  assert.equal(spaces.get(u, travel.id)?.parentId, undefined)
  await assert.rejects(patch(travel.id, { name: 'Renamed', parentId: 42 }), { code: 'invalid_input' })
  assert.equal((await create({ name: 'Kyoto', parentId: 'nope' })).code, 400)
})

test('items are put in and taken out by address, and the list carries each space whole', async () => {
  fresh()
  const a = save({ id: 'a', title: 'A' })
  const { id } = spaces.create(u, { name: 'S' })
  const at = `/api/v1/spaces/${id}/items`
  const put = await call('PUT', `${at}/${a.id}`)
  assert.deepEqual([put.status, record(put.body.space).itemIds], [200, ['a']])
  const [listed] = records((await call('GET', '/api/v1/spaces')).body.spaces)
  assert.deepEqual([listed.count, listed.removedIds], [1, []])
  assert.deepEqual([records(listed.covers)[0].title, records(listed.covers)[0].id], ['A', 'a'])
  const taken = record((await call('DELETE', `${at}/${a.id}`)).body.space)
  assert.deepEqual([taken.itemIds, taken.removedIds], [[], ['a']])
  assert.equal((await call('PUT', `${at}/nope`)).body.code, 'not_found')
  assert.equal((await call('PUT', `/api/v1/spaces/nope/items/${a.id}`)).body.code, 'not_found')
  assert.equal((await call('DELETE', `/api/v1/spaces/${id}`)).status, 200)
  assert.equal((await call('DELETE', `/api/v1/spaces/${id}`)).body.code, 'not_found')
})

test('the switch that lets Kothai add to a space is an update of its own', async () => {
  fresh()
  const { id } = spaces.create(u, { name: 'Trip' })
  assert.equal((await patch(id, { auto: true })).code, 200)
  assert.equal(spaces.get(u, id)?.auto, true)
})
