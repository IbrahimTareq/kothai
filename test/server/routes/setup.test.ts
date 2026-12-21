// Creating the account on an install nobody has claimed: POST /api/v1/setup, with
// the code printed in the log. Its own file because config.ts freezes the
// environment at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-setup-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
delete process.env.KOTHAI_PASSWORD
process.env.KOTHAI_SETUP_CODE = 'the-right-code'
const { createServer } = await import('../../../apps/server/router.ts')
const { claimInstall, resetLink } = await import('../../../apps/server/accounts/index.ts')
const accounts = await import('../../../apps/server/core/db/accounts.ts')
const { _useMemoryDb, ownerId } = await import('../../../apps/server/core/db/open.ts')

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { jsonBody, listenOnLoopback } from '../../helpers/http.ts'

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.closeAllConnections()
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})
// A new library is a new install, with its own count of wrong codes.
beforeEach(() => _useMemoryDb())

const good = { code: 'the-right-code', email: 'Me@Example.com', password: 'a long password' }
const post = async (route: string, body: unknown) => {
  const res = await fetch(`${BASE}/api/v1${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, code: (await jsonBody(res)).code, headers: res.headers }
}
const setup = (change: Partial<typeof good> = {}) => post('/setup', { ...good, ...change })
const needed = async () => (await jsonBody(await fetch(`${BASE}/api/v1/info`))).setupNeeded

test('the code creates the account, signs this browser in, and works no more', async () => {
  assert.equal(await needed(), true)
  const r = await setup()
  assert.equal(r.status, 200)
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: { cookie } })).status, 200)
  assert.equal(accounts.userByEmail('me@example.com')?.id, ownerId())
  assert.equal(await needed(), false)
  const again = await setup({ email: 'thief@example.com' })
  assert.deepEqual([again.status, again.code], [409, 'already_set_up'])
  assert.equal(accounts.userByEmail('thief@example.com'), null)
  // The same answer to a wrong code: it must not say which codes are right, since
  // the old KOTHAI_PASSWORD may be the account's password now.
  assert.equal((await setup({ code: 'wrong' })).code, 'already_set_up')
})

test('a wrong code creates nothing', async () => {
  const r = await setup({ code: 'a-wrong-code' })
  assert.deepEqual([r.status, r.code], [403, 'bad_code'])
  assert.equal(accounts.isClaimed(ownerId()), false)
})

test('five wrong codes lock setup for everyone, right code included', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await setup({ code: `guess-${i}` })).status, 403)
  const r = await setup()
  assert.deepEqual([r.status, r.code], [429, 'rate_limited'])
  assert.ok(Number(r.headers.get('retry-after')) > 14 * 60)
  assert.equal(accounts.isClaimed(ownerId()), false)
})

test('the lock ends after 15 minutes', async () => {
  const at = (min: number) => Date.now() + min * 60_000
  for (let i = 0; i < 5; i++) await claimInstall({ ...good, code: 'guess' }, at(0))
  assert.ok('error' in (await claimInstall(good, at(14))))
  assert.ok('userId' in (await claimInstall(good, at(16))))
})

// The sign-in lock once let the last of 60 guesses sent at once through, because
// a failure was counted only after the password had been hashed.
test('guesses sent all at once are counted too', async () => {
  const all = await Promise.all(Array.from({ length: 30 }, (_, i) => setup({ code: `guess-${i}` })))
  assert.equal(all.filter(r => r.status === 403).length, 5)
  assert.equal((await setup()).status, 429)
})

test('two people at the same moment make one account', async () => {
  const both = await Promise.all([setup(), setup({ email: 'other@example.com' })])
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409])
})

test('a short password or a bad email is said, and costs no try', async () => {
  for (let i = 0; i < 6; i++) {
    const r = await setup(i % 2 ? { password: 'short' } : { email: 'nope' })
    assert.deepEqual([r.status, r.code], [400, 'invalid_input'])
  }
  assert.equal((await setup()).status, 200)
})

test('an unclaimed install shows the setup page everywhere, and never the code', async () => {
  for (const at of ['/', '/settings', '/reset']) {
    const page = await (await fetch(`${BASE}${at}`)).text()
    assert.match(page, /name="code"/, at)
    assert.match(page, /kothai logs/, 'says where the code is')
    assert.ok(!page.includes(good.code))
  }
})

// A reset link signs in whoever opens it. With no account it would have been a
// second way to claim the install, without the code.
test('a reset link does not open an install nobody has claimed', async () => {
  const token = resetLink(ownerId(), 'http://x').split('#')[1]
  const r = await post('/password', { token, password: 'a long password', email: 'me@example.com' })
  assert.deepEqual([r.status, r.code, r.headers.get('set-cookie')], [410, 'bad_link', null])
  assert.equal(accounts.isClaimed(ownerId()), false)
})
