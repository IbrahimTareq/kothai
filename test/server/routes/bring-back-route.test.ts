// "Worth another look" over the API.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { weekOf } from '../../../apps/server/bringback/weekly.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const add = (days: number, tags: string[]) => library.save({ tags, createdAt: ago(days), labelledAt: ago(0) }).id

beforeEach(() => {
  library.fresh()
  for (let i = 0; i < 30; i++) add(3, [`filler${i}`])
})
const week = async () => (await call('GET', '/api/v1/bring-back')).body

test("the week's picks are the cards the board shows", async () => {
  const id = add(300, ['umrah', 'makkah'])
  const because = add(1, ['umrah', 'makkah'])
  const body = await week()
  assert.deepEqual(Object.keys(body).sort(), ['picks', 'week'])
  assert.equal(body.week, weekOf(Date.now()))
  const [pick, ...rest] = records(body.picks)
  const board = records((await call('GET', '/api/v1/items')).body.items)
  assert.deepEqual(
    pick.item,
    board.find(i => i.id === id),
  )
  assert.deepEqual([record(pick.because).id, rest.length], [because, 0])
})

test('hiding names its week', async () => {
  add(300, ['umrah', 'makkah'])
  add(1, ['umrah', 'makkah'])
  assert.equal(records((await week()).picks).length, 1)
  await call('POST', '/api/v1/bring-back/hide', { week: weekOf(Date.now() - 7 * DAY) })
  assert.equal(records((await week()).picks).length, 1)
  const r = await call('POST', '/api/v1/bring-back/hide', { week: weekOf(Date.now()) })
  assert.deepEqual([r.status, r.body], [200, { ok: true }])
  assert.deepEqual((await week()).picks, [])
  assert.equal((await call('POST', '/api/v1/bring-back/hide', {})).status, 400)
})
