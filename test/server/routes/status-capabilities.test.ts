// /api/status against the real handler with a stubbed response: the fields the
// client reads and the first-run gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider, _reset } from '../../../apps/server/ai/index.ts'
import { handleStatus } from '../../../apps/server/routes/status.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { mockRes } from '../../helpers/http.ts'
import { fresh, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

test('handleStatus still carries the fields the client already reads', async () => {
  fresh()
  _reset()
  await initProvider({})
  const { res, sent } = mockRes()
  handleStatus(res)
  const body = sent.json()
  for (const k of ['roles', 'aggregate', 'configured', 'count']) {
    assert.ok(k in body, `missing ${k}`)
  }
})

const status = async (on: Partial<Record<'llm' | 'embed' | 'vision', boolean>> = {}) => {
  _reset()
  await initProvider({}, { load: () => provider({ roleEnabled: role => on[role] ?? false }) })
  const { res, sent } = mockRes()
  handleStatus(res)
  return sent.json()
}

test('a new install has not finished first run; one that has, has', async () => {
  fresh()
  assert.equal((await status()).configured, false)
  settings.save(u, { configured: true })
  assert.equal((await status()).configured, true)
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
