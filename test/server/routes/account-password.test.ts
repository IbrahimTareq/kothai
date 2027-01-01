// Changing a password while signed in.
import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createKey, signIn, startSession } from '../../../apps/server/accounts/index.ts'
import { setPassword } from '../../../apps/server/core/db/accounts.ts'
import { COOKIE_NAME, hashPassword } from '../../../apps/server/lib/auth.ts'
import { call } from '../../helpers/call.ts'
import * as lib from '../../helpers/library.ts'

const hashed = await hashPassword('old password')
beforeEach(() => {
  lib.fresh()
  setPassword(lib.u, hashed, 'me@example.com')
})
const browser = (id = lib.u) => ({ cookie: `${COOKIE_NAME}=${startSession(id)}` })
const change = (current: string, password: string, headers: Record<string, string> = browser()) =>
  call('PUT', '/api/v1/account/password', { current, password }, headers)
const reads = async (headers: Record<string, string>) =>
  (await call('GET', '/api/v1/items', undefined, headers)).status === 200

test('it takes the new password, keeps this browser and keys, and signs other browsers out', async () => {
  const [here, elsewhere] = [browser(), browser()]
  const key = { authorization: `Bearer ${createKey(lib.u, 'Script', 'full').token}` }
  assert.equal((await change('old password', 'a new password', here)).status, 200)
  assert.equal(await signIn('me@example.com', 'a new password'), lib.u)
  assert.equal(await signIn('me@example.com', 'old password'), null)
  assert.deepEqual([await reads(here), await reads(elsewhere), await reads(key)], [true, false, true])
})

test('without the current password nothing changes', async () => {
  const [here, elsewhere] = [browser(), browser()]
  const r = await change('a guess', 'a new password', here)
  // A 401 would make the web app reload, as if signed out.
  assert.deepEqual([r.status, r.body.code], [403, 'wrong_password'])
  assert.equal(await signIn('me@example.com', 'old password'), lib.u)
  assert.equal(await reads(elsewhere), true)
})

test('a new password too short is refused', async () => {
  const r = await change('old password', 'short')
  assert.deepEqual([r.status, r.body.code], [400, 'invalid_input'])
})

// A browser left signed in must not be a way to guess the password at leisure.
test('ten wrong guesses lock it, sent one by one or all at once', async () => {
  const here = browser()
  const all = await Promise.all(Array.from({ length: 12 }, () => change('a guess', 'a new password', here)))
  assert.equal(all.filter(r => r.status === 403).length, 10)
  const right = await change('old password', 'a new password', here)
  assert.deepEqual([right.status, right.body.code], [429, 'rate_limited'])
  assert.ok(Number(right.headers.get('retry-after')) > 0)
})

test("a member changes their own, and never the owner's", async () => {
  const anna = lib.addMember('anna@example.com')
  setPassword(anna, hashed)
  const owner = browser()
  assert.equal((await change('old password', 'anna’s new one', browser(anna))).status, 200)
  assert.equal(await signIn('anna@example.com', 'anna’s new one'), anna)
  assert.equal(await signIn('me@example.com', 'old password'), lib.u)
  assert.equal(await reads(owner), true)
})

test('a save-only key cannot change it', async () => {
  const key = { authorization: `Bearer ${createKey(lib.u, 'Shortcut', 'save').token}` }
  assert.equal((await change('old password', 'a new password', key)).status, 401)
})
