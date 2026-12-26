// POST /api/v1/spaces/sort: "Sort my saves", how it is going, and its Undo.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { call } from '../../helpers/call.ts'
import { record } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'
import * as ai from '../../../apps/server/ai/index.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'

const SORT = '/api/v1/spaces/sort'
let on = true
let hold: Promise<void> | null = null
beforeEach(async () => {
  fresh()
  on = true
  hold = null
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          roleEnabled: () => on,
          pickSpaces: async () => {
            await hold
            return [{ name: 'Coffee', holds: 'Beans.' }]
          },
          sortSaves: async (_, saves) => saves.map(() => [0]),
        }),
    },
  )
})
const fill = (n: number) => {
  for (let i = 0; i < n; i++) save({ title: `Coffee ${i}` })
}
const state = async () => record((await call('GET', SORT)).body.sort).state
const ended = async () => {
  while ((await state()) === 'running') await new Promise(r => setTimeout(r, 1))
}

test('a press is answered at once, looked up while it runs, and undone', async () => {
  assert.deepEqual((await call('GET', SORT)).body, { sort: null })
  fill(50)
  const pressed = await call('POST', SORT)
  assert.equal(pressed.status, 202)
  assert.equal(record(pressed.body.sort).state, 'running')
  const now = record(record(pressed.body.sort).now)
  assert.ok(Array.isArray(now.pile))
  // No more of a save than a card shows.
  assert.deepEqual(Object.keys(record(now.pile[0])), ['id', 'title', 'thumb'])
  await ended()
  assert.equal('now' in record((await call('GET', SORT)).body.sort), false)
  assert.equal(spaces.all(u)[0].count, 50)
  const undone = await call('POST', `${SORT}/undo`)
  assert.equal(undone.status, 200)
  assert.equal(record(undone.body.sort).state, 'undone')
  assert.equal((await call('POST', `${SORT}/undo`)).status, 200, 'twice is once')
  assert.deepEqual(spaces.all(u), [])
})

test('a press is refused, and says why, when it cannot be done', async () => {
  const refused = async () => {
    const r = await call('POST', SORT)
    return [r.status, r.body.code]
  }
  fill(49)
  assert.deepEqual(await refused(), [409, 'too_few'])
  on = false
  assert.deepEqual(await refused(), [409, 'llm_off'])
  on = true
  save({ title: 'x', pending: true })
  assert.deepEqual(await refused(), [409, 'still_reading'])
  fresh()
  fill(49)
  on = true
  fill(1)
  let go = () => {}
  hold = new Promise(r => {
    go = r
  })
  assert.equal((await call('POST', SORT)).status, 202)
  assert.deepEqual(await refused(), [409, 'sorting'])
  go()
  await ended()
})

test('with no press to undo there is nothing to undo', async () => {
  assert.equal((await call('POST', `${SORT}/undo`)).status, 404)
})
