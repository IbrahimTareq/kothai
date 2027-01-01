// /api/v1/status against the real handler with a stubbed response: the fields the
// client reads and the first-run gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider, _reset } from '../../../apps/server/ai/index.ts'
import { handleStatus } from '../../../apps/server/routes/status.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { claim, fail, queue } from '../../../apps/server/core/db/jobs.ts'
import { mockRes, record } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

test('handleStatus still carries the fields the client already reads', async () => {
  fresh()
  _reset()
  await initProvider({})
  const { res, sent } = mockRes()
  await handleStatus({ userId: me(), accountId: me() }, res)
  const body = sent.json()
  for (const k of ['roles', 'aggregate', 'configured', 'count']) {
    assert.ok(k in body, `missing ${k}`)
  }
})

const status = async (on: Partial<Record<'llm' | 'embed' | 'vision' | 'speech', boolean>> = {}) => {
  _reset()
  await initProvider({}, { load: () => provider({ roleEnabled: role => on[role] ?? false }) })
  const { res, sent } = mockRes()
  await handleStatus({ userId: me(), accountId: me() }, res)
  return sent.json()
}

test('a new install has not finished first run; one that has, has', async () => {
  fresh()
  assert.equal((await status()).configured, false)
  settings.save(u, { configured: true })
  assert.equal((await status()).configured, true)
})

test('the network address is what the installer passed, or nothing', async t => {
  fresh()
  t.after(() => delete process.env.KOTHAI_NETWORK_ADDRESS)
  assert.equal((await status()).networkAddress, null)
  process.env.KOTHAI_NETWORK_ADDRESS = 'http://mac.local:5173'
  assert.equal((await status()).networkAddress, 'http://mac.local:5173')
})

// What Ask does (routes/ask.ts) and what its box says have to be the same.
test('Ask says it finds by words only, for as long as that is so', async () => {
  fresh()
  const { id } = save()
  const wordsOnly = async (embed = true) => record((await status({ llm: true, embed })).ai).keywordOnly
  assert.equal(await wordsOnly(false), true, 'no embedding model')
  assert.equal(await wordsOnly(), false)
  queue(u, id, 'index', { priority: 10, reason: 'save' })
  assert.equal(await wordsOnly(), false, 'one new item does not turn meaning off for the rest')
  queue(u, id, 'index', { priority: 10, reason: 'reembed' })
  assert.equal(await wordsOnly(), true, 'the whole library is being indexed for a new model')
  const job = claim('ai', Date.now())
  assert.ok(job)
  assert.equal(await wordsOnly(), true, 'the last of it is still running')
  fail(job, new Error('timed out'), { transient: true })
  assert.equal(await wordsOnly(), false, 'one item that keeps failing does not hold up the rest')
})

// The upgrade that removed on-device AI left such installs with nothing to run
// on, and nothing on screen that said so.
test('a library from when AI ran on the device is told to connect one, until it does', async () => {
  fresh()
  settings.save(u, { configured: true })
  assert.deepEqual((await status()).ai, { upgradeNeeded: false, keywordOnly: true })
  db().exec("INSERT INTO meta VALUES ('was_on_device', '1')")
  assert.deepEqual((await status()).ai, { upgradeNeeded: true, keywordOnly: true })
  assert.deepEqual((await status({ llm: true })).ai, { upgradeNeeded: false, keywordOnly: true })
})
