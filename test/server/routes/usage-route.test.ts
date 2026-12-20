// GET /api/v1/usage: where model time and money went, for Settings.
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { listenOnLoopback, mockRes, record, records } from '../../helpers/http.ts'
import { createServer } from '../../../apps/server/router.ts'
import { insertUsage } from '../../../apps/server/core/db/usage.ts'
import { fresh, u } from '../../helpers/library.ts'
import { handleUsage } from '../../../apps/server/routes/usage.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

const DAY = 86_400_000
const row = (at: number, step: string) => ({
  at,
  step,
  trigger: 'save',
  provider: 'remote' as const,
  model: 'm',
  ok: true,
  status: 200,
  inputTokens: 10,
  outputTokens: 2,
  cachedTokens: null,
  reasoningTokens: null,
  costUsd: null,
  ms: 100,
})

async function get(url: string) {
  const { res, sent } = mockRes()
  await handleUsage(me(), res, new URL(url, 'http://x'))
  assert.equal(sent.code, 200)
  return sent.json()
}

beforeEach(() => {
  fresh()
})

test('totals and groups cover only the asked-for window', async () => {
  insertUsage(u, row(Date.now() - 2 * DAY, 'classify'))
  insertUsage(u, row(Date.now() - 10 * DAY, 'vision'))
  const body = await get('/api/v1/usage?days=7')
  assert.equal(body.days, 7)
  assert.equal(record(body.totals).calls, 1)
  assert.deepEqual(
    records(body.byStep).map(g => g.key),
    ['classify'],
  )
})

for (const [query, days] of [
  ['', 30],
  ['?days=abc', 30],
  ['?days=-5', 30],
  ['?days=0', 30],
  ['?days=1e9', 90],
  ['?days=12.7', 12],
] as const) {
  test(`days${query || ' (absent)'} reads as ${days}`, async () => {
    assert.equal((await get(`/api/v1/usage${query}`)).days, days)
  })
}

test('the route is registered', async () => {
  const server = createServer()
  after(() => server.close())
  const { fetchSignedIn } = await import('../../helpers/call.ts')
  const res = await fetchSignedIn(`http://127.0.0.1:${await listenOnLoopback(server)}/api/v1/usage`)
  assert.equal(res.status, 200)
  assert.equal(record(await res.json()).days, 30)
})
