// An install that set KOTHAI_PASSWORD before accounts: its first sign-in after
// the upgrade asks only for an email, and keeps the password it already uses.
// Its own file because config.ts freezes the environment at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-upgrade-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
process.env.KOTHAI_PASSWORD = 'old shared password'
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
  assert.equal((await signIn('Me@Example.com', 'old shared password')).status, 200)
  assert.equal(accounts.userByEmail('me@example.com')?.id, ownerId())
  // A second email with the same password is now just a wrong email.
  assert.equal((await signIn('other@example.com', 'old shared password')).status, 401)
  assert.equal(accounts.userByEmail('other@example.com'), null)
  assert.equal((await signIn('me@example.com', 'old shared password')).status, 200)
})

test('any other password claims nothing, and neither does something that is not an email', async () => {
  assert.equal((await signIn('me@example.com', 'guess')).status, 401)
  assert.equal((await signIn('not an email', 'old shared password')).status, 401)
  assert.equal(accounts.isClaimed(ownerId()), false)
})
