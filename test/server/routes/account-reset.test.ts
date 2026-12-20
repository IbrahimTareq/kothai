// A link to set a password: from the command line, from KOTHAI_RESET_PASSWORD,
// and, on an install nobody has claimed, the way the account is created.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-reset-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
delete process.env.KOTHAI_PASSWORD
const { createServer } = await import('../../../apps/server/router.ts')
const { createKey, resetLink, startSession } = await import('../../../apps/server/accounts/index.ts')
const accounts = await import('../../../apps/server/core/db/accounts.ts')
const { _useMemoryDb, db, ownerId } = await import('../../../apps/server/core/db/open.ts')
const { COOKIE_NAME, hashPassword } = await import('../../../apps/server/lib/auth.ts')

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { jsonBody, listenOnLoopback } from '../../helpers/http.ts'

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})
beforeEach(() => _useMemoryDb())

const claim = async () => accounts.setPassword(ownerId(), await hashPassword('old password'), 'me@example.com')
const tokenOf = (link: string) => link.slice(link.indexOf('#') + 1)
const setPassword = (body: Record<string, string>) =>
  fetch(`${BASE}/api/v1/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
const signIn = (email: string, password: string) =>
  fetch(`${BASE}/api/v1/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })

test('a link sets a new password once, signs this browser in, and signs every other out', async () => {
  await claim()
  const other = `${COOKIE_NAME}=${startSession(ownerId())}`
  const { token: key } = createKey(ownerId(), 'Shortcut', 'save')
  const token = tokenOf(resetLink(ownerId(), 'http://x'))
  const res = await setPassword({ token, password: 'a new password' })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('set-cookie') ?? '', /stash_session=/)
  assert.equal((await signIn('me@example.com', 'a new password')).status, 200)
  assert.equal((await signIn('me@example.com', 'old password')).status, 401)
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: { cookie: other } })).status, 401)
  // A Shortcut keeps saving.
  const saved = await fetch(`${BASE}/api/v1/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ url: 'https://example.com/' }),
  })
  assert.equal(saved.status, 200)
  const again = await setPassword({ token, password: 'another password' })
  assert.deepEqual([again.status, (await jsonBody(again)).code], [410, 'bad_link'])
})

test('a link more than an hour old is refused', async () => {
  await claim()
  const token = tokenOf(resetLink(ownerId(), 'http://x', new Date(Date.now() - 61 * 60_000)))
  assert.equal((await setPassword({ token, password: 'a new password' })).status, 410)
})

test('a password too short is refused without using up the link', async () => {
  await claim()
  const token = tokenOf(resetLink(ownerId(), 'http://x'))
  const short = await setPassword({ token, password: 'short' })
  assert.deepEqual([short.status, (await jsonBody(short)).code], [400, 'invalid_input'])
  assert.equal((await setPassword({ token, password: 'long enough now' })).status, 200)
})

test("a claimed account's email is not changed by a link", async () => {
  await claim()
  const token = tokenOf(resetLink(ownerId(), 'http://x'))
  assert.equal((await setPassword({ token, password: 'a new password', email: 'thief@example.com' })).status, 400)
  assert.equal(accounts.userByEmail('thief@example.com'), null)
})

test('on an unclaimed install the link creates the account, and needs an email to', async () => {
  const token = tokenOf(resetLink(ownerId(), 'http://x'))
  assert.equal((await setPassword({ token, password: 'a new password' })).status, 400)
  assert.equal((await setPassword({ token, password: 'a new password', email: 'Me@Example.com' })).status, 200)
  assert.equal(accounts.userByEmail('me@example.com')?.id, ownerId())
  assert.equal((await signIn('me@example.com', 'a new password')).status, 200)
})

test('the link page reads the token from after #, and asks for an email only when unclaimed', async () => {
  const unclaimed = await (await fetch(`${BASE}/reset`)).text()
  assert.match(unclaimed, /location\.hash/)
  assert.match(unclaimed, /name="email"/)
  await claim()
  const claimed = await (await fetch(`${BASE}/reset`)).text()
  assert.doesNotMatch(claimed, /name="email"/)
  assert.match(claimed, /name="password"/)
})

test('no reset link is ever kept in plain text', () => {
  const link = resetLink(ownerId(), 'http://x')
  const rows = JSON.stringify(db().prepare('SELECT * FROM sessions').all())
  assert.ok(!rows.includes(tokenOf(link)))
})

// Hashing came before the link was looked up, so anyone could make the server
// run a 32 MiB scrypt per request with a made-up token, on an open route.
test('a made-up token is refused before any password is hashed', async () => {
  await claim()
  const { setPasswordWithLink } = await import('../../../apps/server/accounts/index.ts')
  const t0 = performance.now()
  for (let i = 0; i < 10; i++) await setPasswordWithLink(`made-up-${i}`, 'a long password', undefined)
  const bad = performance.now() - t0
  const t1 = performance.now()
  for (let i = 0; i < 3; i++) await hashPassword('a long password')
  const three = performance.now() - t1
  assert.ok(bad < three, `ten refusals took ${bad.toFixed(0)} ms, three hashes ${three.toFixed(0)} ms`)
})
