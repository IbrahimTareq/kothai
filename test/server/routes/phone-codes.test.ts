// Connecting a phone: a code shown in a signed-in browser, swapped for a key.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-phone-codes-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
delete process.env.KOTHAI_PASSWORD
const { newPhoneCode, takePhoneCode } = await import('../../../apps/server/accounts/phone-codes.ts')
const { createKey } = await import('../../../apps/server/accounts/index.ts')
const { db, ownerId } = await import('../../../apps/server/core/db/open.ts')
const { call, signedIn } = await import('../../helpers/call.ts')
const { fresh } = await import('../../helpers/library.ts')
const { initProvider } = await import('../../../apps/server/ai/index.ts')
const { provider } = await import('../../helpers/providers.ts')
await initProvider({}, { load: () => provider() })

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { record } from '../../helpers/http.ts'

after(() => rmSync(DATA_DIR, { recursive: true, force: true }))
beforeEach(() => fresh())

const make = async (headers?: Record<string, string>) =>
  String((await call('POST', '/api/v1/phone-codes', undefined, headers)).body.code)
const use = (code: string) =>
  call('POST', '/api/v1/phone-codes/use', { code, keyName: 'Android phone · 24 Dec 2026' }, { cookie: '' })

test('a code becomes a full key, once', async () => {
  const code = await make()
  const first = await use(code)
  assert.equal(first.status, 200)
  const key = record(first.body.key)
  assert.deepEqual([key.scope, key.name], ['full', 'Android phone · 24 Dec 2026'])
  const items = await call('GET', '/api/v1/items', undefined, { authorization: `Bearer ${first.body.token}` })
  assert.equal(items.status, 200)
  const second = await use(code)
  assert.deepEqual([second.status, second.body.code], [410, 'code_expired'])
})

test('two phones racing for one code: one gets in', async () => {
  const code = await make()
  const both = await Promise.all([use(code), use(code)])
  assert.deepEqual(both.map(r => r.status).sort(), [200, 410])
})

test('a code dies after five minutes', () => {
  const now = Date.now()
  assert.equal(takePhoneCode(newPhoneCode(ownerId(), now).code, now + 5 * 60_000 - 1), ownerId())
  assert.equal(takePhoneCode(newPhoneCode(ownerId(), now).code, now + 5 * 60_000), null)
})

// The browser counts for itself: with the server's clock five minutes behind, a
// time sent from here had passed before it arrived, and no QR was ever shown.
test('the answer is the code and no time', async () => {
  assert.deepEqual(Object.keys((await call('POST', '/api/v1/phone-codes')).body), ['code'])
})

test('a new code ends the one before it', () => {
  const first = newPhoneCode(ownerId()).code
  const second = newPhoneCode(ownerId()).code
  assert.equal(takePhoneCode(first), null)
  assert.equal(takePhoneCode(second), ownerId())
})

test("a code opens only its owner's library", () => {
  const a = newPhoneCode('a').code
  const b = newPhoneCode('b').code
  assert.equal(takePhoneCode(b), 'b')
  assert.equal(takePhoneCode(a), 'a')
})

test('a save-only key cannot make a code', async () => {
  const { token } = createKey(ownerId(), 'Shortcut', 'save')
  const r = await call('POST', '/api/v1/phone-codes', undefined, { authorization: `Bearer ${token}` })
  assert.equal(r.status, 401)
})

test('making a code adds no session row', async () => {
  const browser = signedIn()
  const rows = () => db().prepare('SELECT * FROM sessions').all().length
  const before = rows()
  assert.ok(await make(browser))
  assert.equal(rows(), before)
})
