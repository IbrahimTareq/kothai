// An install that set KOTHAI_PASSWORD before accounts: its first sign-in after
// the upgrade asks only for an email, and keeps the password it already uses.
// Its own file because config.ts freezes the environment at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-upgrade-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
// Shorter than a new password may be: it is kept as it is.
process.env.KOTHAI_PASSWORD = 'old pw'
delete process.env.KOTHAI_SETUP_CODE
const { createServer } = await import('../../../apps/server/router.ts')
const accounts = await import('../../../apps/server/core/db/accounts.ts')
const { _useMemoryDb, ownerId } = await import('../../../apps/server/core/db/open.ts')

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listenOnLoopback } from '../../helpers/http.ts'

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})
beforeEach(() => _useMemoryDb())

// What the page sends: the password in use is the code, and stays the password.
const claim = (email: string, password: string) =>
  fetch(`${BASE}/api/v1/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: password, email, password }),
  })
const signIn = (email: string, password: string) =>
  fetch(`${BASE}/api/v1/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })

test('the page says what changed, and asks for an email and the password in use', async () => {
  const page = await (await fetch(`${BASE}/`)).text()
  assert.match(page, /now signs in with an email/)
  assert.match(page, /name="email"/)
})

test('the old password with an email claims the account, once', async () => {
  assert.equal((await claim('Me@Example.com', 'old pw')).status, 200)
  assert.equal(accounts.userByEmail('me@example.com')?.id, ownerId())
  assert.equal((await claim('other@example.com', 'old pw')).status, 409)
  assert.equal((await signIn('other@example.com', 'old pw')).status, 401)
  assert.equal((await signIn('me@example.com', 'old pw')).status, 200)
})

test('any other password claims nothing, and neither does something that is not an email', async () => {
  const wrong = await claim('me@example.com', 'a long guess')
  assert.equal(wrong.status, 403)
  // No code is printed here, so it must not send anyone to look for one.
  const { error } = (await wrong.json()) as { error: string }
  assert.match(error, /password/)
  assert.doesNotMatch(error, /log/)
  assert.equal((await claim('not an email', 'old pw')).status, 400)
  assert.equal(accounts.isClaimed(ownerId()), false)
})

test('signing in claims nothing: there is one way to', async () => {
  assert.equal((await signIn('me@example.com', 'old pw')).status, 401)
  assert.equal(accounts.isClaimed(ownerId()), false)
})

test('a different password chosen with the old one as the code has to be long enough', async () => {
  const res = await fetch(`${BASE}/api/v1/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'old pw', email: 'me@example.com', password: 'short' }),
  })
  assert.equal(res.status, 400)
})
