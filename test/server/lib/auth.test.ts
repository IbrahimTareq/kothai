// Unit tests for apps/server/lib/auth.ts — the primitives behind sign-in:
// password hashes, tokens, cookies and the throttle.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseCookies,
  hashPassword,
  checkPassword,
  sessionCookie,
  clearedCookie,
  isSecureRequest,
  createThrottle,
  bearerToken,
  hashToken,
  newToken,
} from '../../../apps/server/lib/auth.ts'

const PW = 'correct horse battery staple'
const T0 = 1_700_000_000_000

// ---- cookies ------------------------------------------------------------

test('parseCookies: splits a real Cookie header, tolerating spacing', () => {
  assert.deepEqual(parseCookies('a=1; b=2'), { a: '1', b: '2' })
  assert.deepEqual(parseCookies('a=1;b=2'), { a: '1', b: '2' })
})

test('parseCookies: a value containing "=" survives intact (base64 tokens are padded with it)', () => {
  assert.deepEqual(parseCookies('stash_session=abc.def=='), { stash_session: 'abc.def==' })
})

test('parseCookies: no header, empty header and junk all yield an empty object rather than throwing', () => {
  assert.deepEqual(parseCookies(undefined), {})
  assert.deepEqual(parseCookies(''), {})
  assert.deepEqual(parseCookies('novalue'), {})
})

// ---- passwords ----------------------------------------------------------

test('a password hash checks its own password and not a near miss', async () => {
  const stored = await hashPassword(PW)
  assert.match(stored, /^scrypt\$15\$8\$1\$/)
  assert.equal(await checkPassword(PW, stored), true)
  assert.equal(await checkPassword(`${PW}!`, stored), false)
  assert.equal(await checkPassword('', stored), false)
})

test('two hashes of one password differ: each has its own salt', async () => {
  assert.notEqual(await hashPassword(PW), await hashPassword(PW))
})

// The parameters travel with the hash, so raising them later does not lock
// out everyone whose password was hashed before.
test('a hash made with other parameters still checks', async () => {
  const { scryptSync, randomBytes } = await import('node:crypto')
  const salt = randomBytes(16)
  const hash = scryptSync(PW, salt, 32, { N: 2 ** 10, r: 8, p: 1 })
  const stored = `scrypt$10$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`
  assert.equal(await checkPassword(PW, stored), true)
  assert.equal(await checkPassword('nope', stored), false)
})

// An unclaimed account has no hash at all; a damaged one must not throw out of
// sign-in, nor ask scrypt for a memory-exhausting N.
test('a missing or malformed stored hash checks nothing, without throwing', async () => {
  for (const stored of ['', 'scrypt$15$8$1$', 'plain', 'scrypt$40$8$1$c2FsdA$aGFzaA', 'scrypt$x$8$1$a$b'])
    assert.equal(await checkPassword(PW, stored), false, stored)
})

// ---- tokens -------------------------------------------------------------

test('a new token is 256 random bits, and only its hash is kept', () => {
  const t = newToken()
  assert.match(t, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(newToken(), t)
  assert.match(hashToken(t), /^[0-9a-f]{64}$/)
})

test('bearerToken: only a Bearer header carries a token', () => {
  assert.equal(bearerToken('Bearer abc123'), 'abc123')
  assert.equal(bearerToken('bearer abc123'), 'abc123')
  for (const junk of ['Bearer ', 'abc123', 'Basic abc123', undefined, null, 42, {}])
    assert.equal(bearerToken(junk), null, String(junk))
})

// ---- Set-Cookie ---------------------------------------------------------

test('sessionCookie: HttpOnly, SameSite=Lax and Path=/ are always present', () => {
  const c = sessionCookie('tok', { secure: false, maxAgeSec: 100 })
  assert.match(c, /^stash_session=tok;/)
  assert.match(c, /HttpOnly/)
  assert.match(c, /SameSite=Lax/)
  assert.match(c, /Path=\//)
  assert.match(c, /Max-Age=100/)
})

test('sessionCookie: Secure is set only over TLS — hardcoding it would break every plain-HTTP LAN install', () => {
  assert.doesNotMatch(sessionCookie('tok', { secure: false }), /Secure/)
  assert.match(sessionCookie('tok', { secure: true }), /Secure/)
})

test('clearedCookie: expires the cookie immediately', () => {
  assert.match(clearedCookie({ secure: false }), /stash_session=;/)
  assert.match(clearedCookie({ secure: false }), /Max-Age=0/)
})

test('isSecureRequest: direct TLS or a proxy that says https; plain HTTP otherwise', () => {
  assert.equal(isSecureRequest({ headers: {}, socket: { encrypted: true } }), true)
  assert.equal(isSecureRequest({ headers: { 'x-forwarded-proto': 'https' }, socket: {} }), true)
  // A proxy chain reports a list; the client-facing hop is the first entry.
  assert.equal(isSecureRequest({ headers: { 'x-forwarded-proto': 'https,http' }, socket: {} }), true)
  assert.equal(isSecureRequest({ headers: {}, socket: {} }), false)
  assert.equal(isSecureRequest({ headers: { 'x-forwarded-proto': 'http' }, socket: {} }), false)
})

// ---- login throttle -----------------------------------------------------

test('createThrottle: allows attempts up to the limit, then locks the key out', () => {
  const t = createThrottle({ max: 3, windowMs: 60_000 })
  for (let i = 0; i < 3; i++) {
    assert.equal(t.check('1.2.3.4', T0).allowed, true)
    t.fail('1.2.3.4', T0)
  }
  assert.equal(t.check('1.2.3.4', T0).allowed, false)
})

test('createThrottle: reports how long the caller must wait', () => {
  const t = createThrottle({ max: 1, windowMs: 60_000 })
  t.fail('1.2.3.4', T0)
  const { allowed, retryAfterSec } = t.check('1.2.3.4', T0 + 20_000)
  assert.equal(allowed, false)
  assert.equal(retryAfterSec, 40)
})

test('createThrottle: failures age out of the window', () => {
  const t = createThrottle({ max: 2, windowMs: 60_000 })
  t.fail('1.2.3.4', T0)
  t.fail('1.2.3.4', T0 + 1000)
  assert.equal(t.check('1.2.3.4', T0 + 2000).allowed, false)
  assert.equal(t.check('1.2.3.4', T0 + 61_500).allowed, true, 'both failures are older than the window')
})

test('createThrottle: a successful login clears the key', () => {
  const t = createThrottle({ max: 2, windowMs: 60_000 })
  t.fail('1.2.3.4', T0)
  t.fail('1.2.3.4', T0)
  assert.equal(t.check('1.2.3.4', T0).allowed, false)
  t.succeed('1.2.3.4')
  assert.equal(t.check('1.2.3.4', T0).allowed, true)
})

test('createThrottle: keys are independent, so one attacker cannot lock everyone else out', () => {
  const t = createThrottle({ max: 1, windowMs: 60_000 })
  t.fail('1.2.3.4', T0)
  assert.equal(t.check('1.2.3.4', T0).allowed, false)
  assert.equal(t.check('5.6.7.8', T0).allowed, true)
})

// Memory was capped at 64 MiB whatever the stored cost said, so a hash made at
// 2^16 threw "memory limit exceeded": raising the cost would have locked out
// every password hashed after it.
test('a hash made at a higher cost than today still checks', async () => {
  const { scryptSync, randomBytes } = await import('node:crypto')
  const salt = randomBytes(16)
  const hash = scryptSync(PW, salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
  const stored = `scrypt$16$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`
  assert.equal(await checkPassword(PW, stored), true)
})
