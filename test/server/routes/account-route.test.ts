// Signing in, the gate in front of every route, and keys, through a REAL
// listening server: the gate's whole claim is that it sits in front of
// everything the router can reach, so calling handlers directly would test the
// opposite of what matters.
//
// Its own data directory: routes past the gate stage files there, and left to
// default it was the checkout's ./data, the developer's real library.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-account-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
delete process.env.KOTHAI_PASSWORD
const { createServer } = await import('../../../apps/server/router.ts')
const { handleSignIn } = await import('../../../apps/server/routes/account.ts')
const { hashPassword } = await import('../../../apps/server/lib/auth.ts')
const accounts = await import('../../../apps/server/core/db/accounts.ts')
const { _useMemoryDb, ownerId } = await import('../../../apps/server/core/db/open.ts')
const { initProvider } = await import('../../../apps/server/ai/index.ts')
const { provider } = await import('../../helpers/providers.ts')
// A save asks which models are on, so the provider is set up first, as the
// server does before it listens. None is on.
await initProvider({}, { load: () => provider() })

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { jsonBody, listenOnLoopback, mockReq, mockRes } from '../../helpers/http.ts'

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})

const EMAIL = 'me@example.com'
const PASSWORD = 'correct horse'
// Hashed once: every test starts from a fresh library with this account.
const HASH = await hashPassword(PASSWORD)
beforeEach(() => {
  _useMemoryDb()
  accounts.setPassword(ownerId(), HASH, EMAIL)
})

const send = (method: string, p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
const signIn = (email: string, password: string) => send('POST', '/api/v1/sessions', { email, password })
async function cookieOf(email = EMAIL, password = PASSWORD) {
  const res = await signIn(email, password)
  const setCookie = res.headers.get('set-cookie')
  assert.ok(setCookie, 'a sign-in must set a session cookie')
  return setCookie.split(';')[0]
}

// ---- what is reachable without a session --------------------------------

test('a navigation without a session gets the sign-in page; the SPA shell does not leak', async () => {
  for (const p of ['/', '/settings', '/space/abc123']) {
    const res = await fetch(`${BASE}${p}`)
    assert.equal(res.status, 200, p)
    assert.match(res.headers.get('content-type') ?? '', /text\/html/)
    const page = await res.text()
    assert.match(page, /name="email"/)
    assert.match(page, /fetch\('\/api\/v1\/sessions'/)
  }
})

test('a hashed asset without a session is refused rather than answered with sign-in HTML', async () => {
  // Serving the page here would hand the browser HTML where it asked for
  // JavaScript, which surfaces as a confusing syntax error instead of a sign-in.
  assert.equal((await fetch(`${BASE}/assets/index-abc12345.js`)).status, 401)
})

test('the sign-in page can load its font, so the gate does not have to be ugly', async () => {
  // A 401 is the regression (the font must pass); a 404 is only an unbuilt
  // tree, which serves ./dist.
  assert.notEqual((await fetch(`${BASE}/vendor/fonts/Geist-latin.woff2`)).status, 401)
})

test('/api/health answers without a session — the container healthcheck has no credentials', async () => {
  const res = await fetch(`${BASE}/api/health`)
  assert.equal(res.status, 200)
  assert.equal((await jsonBody(res)).ok, true)
})

// ---- signing in ---------------------------------------------------------

test('the right email and password give a hardened session cookie that opens the API', async () => {
  const res = await signIn(' Me@Example.com ', PASSWORD)
  assert.equal(res.status, 200)
  const cookie = res.headers.get('set-cookie') ?? ''
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Lax/)
  assert.match(cookie, /Max-Age=31536000/)
  // Plain HTTP here, so Secure must be absent or the browser drops the cookie.
  assert.doesNotMatch(cookie, /Secure/)
  const items = await fetch(`${BASE}/api/v1/items`, { headers: { cookie: cookie.split(';')[0] } })
  assert.equal(items.status, 200)
})

test('a wrong email and a wrong password get the same answer and no cookie', async () => {
  const wrongPassword = await signIn(EMAIL, 'nope')
  const wrongEmail = await signIn('stranger@example.com', PASSWORD)
  for (const res of [wrongPassword, wrongEmail]) {
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('set-cookie'), null)
    assert.deepEqual(await jsonBody(res), { error: 'Wrong email or password.', code: 'bad_credentials' })
  }
})

// Without the dummy check, an unknown email answered at once and a known one
// after a scrypt: the time alone said which emails have accounts.
test('an unknown email takes about as long as a wrong password', async () => {
  const time = async (email: string) => {
    const t = performance.now()
    await signIn(email, 'nope')
    return performance.now() - t
  }
  const known = await time(EMAIL)
  const unknown = await time('stranger@example.com')
  assert.ok(unknown > known / 3, `unknown ${unknown.toFixed(1)} ms, known ${known.toFixed(1)} ms`)
})

test('the password of a claimed account is not KOTHAI_PASSWORD, whatever is set', async () => {
  assert.equal((await signIn('new@example.com', 'anything')).status, 401)
  assert.equal(accounts.userByEmail('new@example.com'), null)
})

test('an old cookie, signed with the shared password, is nobody', async () => {
  const old = `stash_session=${Date.now() + 1e9}.c2lnbmF0dXJlLW9mLXRoZS1vbGQta2luZA`
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: { cookie: old } })).status, 401)
})

test('signing out ends the session: the same cookie is refused afterwards', async () => {
  const cookie = await cookieOf()
  const res = await send('DELETE', '/api/v1/sessions/current', {}, { cookie })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('set-cookie') ?? '', /Max-Age=0/)
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: { cookie } })).status, 401)
})

// ---- keys ---------------------------------------------------------------

const createKey = async (cookie: string, scope: 'save' | 'full', name = 'Phone') => {
  const res = await send('POST', '/api/v1/keys', { name, scope }, { cookie })
  assert.equal(res.status, 200)
  return (await res.json()) as { key: { id: string; name: string; scope: string }; token: string }
}

test('a key is shown once, listed without its token, and stops working once removed', async () => {
  const cookie = await cookieOf()
  const { key, token } = await createKey(cookie, 'full', 'Laptop script')
  assert.deepEqual([key.name, key.scope], ['Laptop script', 'full'])
  const bearer = { authorization: `Bearer ${token}` }
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: bearer })).status, 200)
  const listed = (await (await fetch(`${BASE}/api/v1/keys`, { headers: { cookie } })).json()) as Record<
    string,
    unknown
  >[]
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, key.id)
  assert.ok(listed[0].lastUsedAt, 'its use is recorded')
  assert.ok(!JSON.stringify(listed).includes(token))
  assert.equal((await send('DELETE', `/api/v1/keys/${key.id}`, {}, { cookie })).status, 200)
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: bearer })).status, 401)
  assert.equal((await send('DELETE', `/api/v1/keys/${key.id}`, {}, { cookie })).status, 404)
})

test('a key needs a name and one of the two scopes', async () => {
  const cookie = await cookieOf()
  for (const body of [{ name: '', scope: 'save' }, { name: 'x', scope: 'admin' }, { scope: 'full' }])
    assert.equal((await send('POST', '/api/v1/keys', body, { cookie })).status, 400, JSON.stringify(body))
})

test('a save key saves a link, and nothing else, not even keys', async () => {
  const { token } = await createKey(await cookieOf(), 'save')
  const bearer = { authorization: `Bearer ${token}` }
  const saved = await send('POST', '/api/v1/items', { url: 'https://example.com/a' }, bearer)
  assert.equal(saved.status, 200)
  for (const [method, p] of [
    ['GET', '/api/v1/items'],
    ['GET', '/api/v1/keys'],
    ['POST', '/api/v1/keys'],
    ['DELETE', '/api/v1/sessions/current'],
    ['GET', '/api/v1/backups/now'],
  ]) {
    const res = await send(method, p, method === 'GET' ? undefined : { name: 'x', scope: 'full' }, bearer)
    assert.equal(res.status, 401, `${method} ${p}`)
  }
  assert.equal(accounts.keys(ownerId()).length, 1)
})

// ---- signing in for a key -----------------------------------------------

const signInForKey = (keyName: string, password = PASSWORD) =>
  send('POST', '/api/v1/sessions', { email: EMAIL, password, keyName })
type Signed = { key: { name: string; scope: string }; token: string }

test('sign-in with keyName answers a save key and sets no cookie', async () => {
  const res = await signInForKey('iPhone')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('set-cookie'), null)
  const { key, token } = (await res.json()) as Signed
  assert.deepEqual([key.name, key.scope], ['iPhone', 'save'])
  assert.ok(token)
})

test('that token saves and reads nothing', async () => {
  const { token } = (await (await signInForKey('iPhone')).json()) as Signed
  const bearer = { authorization: `Bearer ${token}` }
  const saved = await send('POST', '/api/v1/items', { url: 'https://example.com/from-the-phone' }, bearer)
  assert.equal(saved.status, 200)
  const { id, alreadySaved } = await jsonBody(saved)
  assert.ok(id)
  assert.equal(alreadySaved, false)
  const items = await fetch(`${BASE}/api/v1/items`, { headers: bearer })
  assert.equal(items.status, 401)
  assert.equal((await jsonBody(items)).code, 'auth_required')
})

test('the key made by signing in is listed with the others', async () => {
  await signInForKey('iPhone')
  const res = await fetch(`${BASE}/api/v1/keys`, { headers: { cookie: await cookieOf() } })
  const listed = (await res.json()) as Signed['key'][]
  assert.deepEqual(
    listed.map(k => [k.name, k.scope]),
    [['iPhone', 'save']],
  )
})

test('scope full answers a key that reads the library and can remove itself', async () => {
  const res = await send('POST', '/api/v1/sessions', {
    email: EMAIL,
    password: PASSWORD,
    keyName: 'Android',
    scope: 'full',
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('set-cookie'), null)
  const { key, token } = (await res.json()) as Signed & { key: { id: string } }
  assert.equal(key.scope, 'full')
  const bearer = { authorization: `Bearer ${token}` }
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: bearer })).status, 200)
  assert.equal((await send('DELETE', `/api/v1/keys/${key.id}`, {}, bearer)).status, 200)
  assert.equal((await fetch(`${BASE}/api/v1/items`, { headers: bearer })).status, 401)
})

test('a wrong password with keyName makes no key', async () => {
  const res = await signInForKey('iPhone', 'nope')
  assert.equal(res.status, 401)
  assert.equal((await jsonBody(res)).code, 'bad_credentials')
  assert.equal(accounts.keys(ownerId()).length, 0)
})

// An mcp key is made in Settings, where it is named for the assistant and its
// secret address shown with its warning. Sign-in took one too once it shared
// createKey's scope list (found in Task 14's review).
test('signing in for an mcp key is refused, and makes no key', async () => {
  const res = await send('POST', '/api/v1/sessions', { email: EMAIL, password: PASSWORD, keyName: 'x', scope: 'mcp' })
  assert.equal(res.status, 401)
  assert.equal((await jsonBody(res)).code, 'bad_credentials')
  assert.equal(accounts.keys(ownerId()).length, 0)
})

// A body the schema refuses is answered like a wrong password, keyName included.
test('an over-long keyName is refused as a failed attempt, and makes no key', async () => {
  const res = await signInForKey('x'.repeat(101))
  assert.equal(res.status, 401)
  assert.equal((await jsonBody(res)).code, 'bad_credentials')
  assert.equal(accounts.keys(ownerId()).length, 0)
  const again = () => from('10.0.5.1', EMAIL, PASSWORD, 'x'.repeat(101))
  for (let i = 0; i < 10; i++) await again()
  assert.equal((await again()).code, 429)
})

// ---- CSRF ---------------------------------------------------------------

test('a change without a JSON content type is refused, even signed in', async () => {
  // SameSite=Lax is site-based and ignores the port, so http://localhost:3000
  // counts as same-site with a Kothai on :5173 and its cookie WOULD ride along.
  // Requiring application/json forces a preflight, and a form cannot send it.
  const cookie = await cookieOf()
  const form = await fetch(`${BASE}/api/v1/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', cookie },
    body: 'url=https://pwned.example',
  })
  assert.equal(form.status, 415)
  for (const method of ['DELETE', 'PATCH']) {
    const res = await fetch(`${BASE}/api/v1/items/whatever`, { method, headers: { cookie } })
    assert.equal(res.status, 415, method)
  }
  // Signing in too: a form on another port must not sign a browser in.
  const signInForm = await fetch(`${BASE}/api/v1/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `email=${EMAIL}&password=x`,
  })
  assert.equal(signInForm.status, 415)
})

test('a backup upload (application/octet-stream) passes the rule — it forces the same preflight', async () => {
  const res = await fetch(`${BASE}/api/v1/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', cookie: await cookieOf() },
    body: 'not a backup',
  })
  assert.equal(res.status, 400, 'reached the route, which refused the body itself')
})

// ---- brute force --------------------------------------------------------

const from = async (
  address: string,
  email: string,
  password: string,
  keyName?: string,
  headers?: Record<string, string>,
) => {
  const req = mockReq({ method: 'POST', body: JSON.stringify({ email, password, keyName }), headers })
  Object.defineProperty(req.socket, 'remoteAddress', { value: address })
  const { res, sent } = mockRes()
  await handleSignIn(req, res)
  return { code: sent.code, retryAfter: res.getHeader('retry-after') }
}

test('one account is locked after ten failures, whichever addresses they came from', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await from(`10.0.0.${i}`, 'locked@example.com', 'x')).code, 401)
  const locked = await from('10.0.1.1', 'locked@example.com', PASSWORD)
  assert.equal(locked.code, 429)
  assert.ok(Number(locked.retryAfter) > 0)
  // Another account from a fresh address is untouched.
  assert.equal((await from('10.0.1.2', EMAIL, PASSWORD)).code, 200)
})

test('one address is locked after ten failures, whichever accounts they tried', async () => {
  for (let i = 0; i < 10; i++) await from('10.0.2.1', `guess${i}@example.com`, 'x')
  // Knowing the password does not get past it.
  assert.equal((await from('10.0.2.1', EMAIL, PASSWORD)).code, 429)
})

// Behind a proxy every request comes from the proxy's own address, so ten wrong
// guesses by a stranger, at any email, kept the owner out for 15 minutes.
test('a stranger behind the same proxy locks out themselves, not the owner', async () => {
  const by = (visitor: string, email: string, password: string) =>
    from('172.18.0.1', email, password, undefined, { 'x-forwarded-for': visitor })
  for (let i = 0; i < 10; i++) assert.equal((await by('203.0.113.9', `proxied${i}@example.com`, 'x')).code, 401)
  assert.equal((await by('203.0.113.9', EMAIL, PASSWORD)).code, 429)
  assert.equal((await by('198.51.100.7', EMAIL, PASSWORD)).code, 200)
})

test('a new forged address for every guess still locks the account', async () => {
  const guess = (i: number) =>
    from('172.18.0.1', 'forged@example.com', 'x', undefined, { 'x-forwarded-for': `192.0.2.${i}` })
  for (let i = 0; i < 10; i++) assert.equal((await guess(i)).code, 401)
  assert.equal((await guess(10)).code, 429)
})

// Each case: ten wrong guesses made as `by`, then the owner signing in as `then`.
type Caller = [peer: string, headers?: Record<string, string>]
const withOwner = ([peer, headers]: Caller) => [peer, EMAIL, PASSWORD, undefined, headers] as const
const afterGuesses = async (name: string, by: Caller, then: Caller) => {
  for (let i = 0; i < 10; i++) await from(by[0], `${name}${i}@example.com`, 'x', undefined, by[1])
  return (await from(...withOwner(then))).code
}

test('only the address the proxy added counts, not what the visitor sent in front of it', async () => {
  const listed = (list: string): Caller => ['127.0.0.1', { 'x-forwarded-for': list }]
  // A guesser naming the owner's address locks out only themselves.
  const guesser = listed('198.51.100.20, 203.0.113.20')
  assert.equal(await afterGuesses('front', guesser, listed('198.51.100.20')), 200)
  assert.equal((await from(...withOwner(listed('198.51.100.99, 203.0.113.20')))).code, 429)
})

// Seen on Railway, 2026-12-31: its edge puts an address of its own last, one of
// several, so no guesser was ever locked and all visitors shared those few. It
// drops what the visitor sent in either header.
test('on Railway the visitor is X-Real-IP, not the edge that comes last in the list', async t => {
  const edge = ['152.233.15.120', '152.233.15.121', '152.233.68.105']
  const railway = (ip: string, i = 0): Caller => [
    `100.64.0.${i + 2}`,
    { 'x-real-ip': ip, 'x-forwarded-for': `${ip}, ${edge[i % edge.length]}` },
  ]
  process.env.RAILWAY_ENVIRONMENT = 'production'
  t.after(() => delete process.env.RAILWAY_ENVIRONMENT)
  for (let i = 0; i < 10; i++) {
    const [peer, headers] = railway('203.0.113.30', i)
    assert.equal((await from(peer, `edge${i}@example.com`, 'x', undefined, headers)).code, 401)
  }
  assert.equal((await from(...withOwner(railway('203.0.113.30', 11)))).code, 429)
  for (const i of edge.keys()) assert.equal((await from(...withOwner(railway('198.51.100.30', i)))).code, 200)
})

// Render ends the list with its own balancer, a private address that changes
// from one request to the next, and keeps what the visitor sent in front.
test('on Render the visitor is CF-Connecting-IP, not the balancer that comes last in the list', async t => {
  const render = (ip: string, i = 0): Caller => [
    `10.226.1.${i + 2}`,
    { 'cf-connecting-ip': ip, 'x-forwarded-for': `192.0.2.${i}, ${ip}, 172.71.195.123, 10.226.90.${i}` },
  ]
  process.env.RENDER = 'true'
  t.after(() => delete process.env.RENDER)
  for (let i = 0; i < 10; i++) {
    const [peer, headers] = render('203.0.113.50', i)
    assert.equal((await from(peer, `render${i}@example.com`, 'x', undefined, headers)).code, 401)
  }
  assert.equal((await from(...withOwner(render('203.0.113.50', 11)))).code, 429)
  assert.equal((await from(...withOwner(render('198.51.100.50', 0)))).code, 200)
})

test('X-Real-IP and CF-Connecting-IP count for nothing elsewhere: other proxies pass on a forged one', async () => {
  const forged = (ip: string): Caller => [
    '10.0.7.1',
    { 'x-real-ip': ip, 'cf-connecting-ip': ip, 'x-forwarded-for': '203.0.113.31' },
  ]
  assert.equal(await afterGuesses('real', forged('198.51.100.31'), forged('198.51.100.32')), 429)
})

test('a connection straight from the internet cannot name another address', async () => {
  const direct = (ip: string): Caller => ['203.0.113.40', { 'x-forwarded-for': ip, 'x-real-ip': ip }]
  assert.equal(await afterGuesses('direct', direct('198.51.100.40'), direct('198.51.100.41')), 429)
})

test('a forwarded address that is no address is not used', async () => {
  const junk = (value: string): Caller => ['10.0.6.1', { 'x-forwarded-for': value }]
  assert.equal(await afterGuesses('junk', junk('unknown'), junk('something else')), 429)
})

test('asking for a key is locked like any sign-in', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await from('10.0.4.1', `key${i}@example.com`, 'x', 'iPhone')).code, 401)
  assert.equal((await from('10.0.4.1', EMAIL, PASSWORD, 'iPhone')).code, 429)
  assert.equal(accounts.keys(ownerId()).length, 0)
})

// The lock was checked before the ~50 ms of scrypt and counted after it, so a
// batch of guesses sent at once all passed the check: 60 in parallel let the
// last, right one in.
test('guesses sent all at once are counted as they arrive, not as they finish', async () => {
  const tries = Array.from({ length: 30 }, (_, i) => from('10.0.3.1', EMAIL, i === 29 ? PASSWORD : `guess ${i}`))
  const codes = (await Promise.all(tries)).map(t => t.code)
  assert.ok(codes.filter(c => c === 401).length <= 10, codes.join(' '))
  assert.equal(codes.at(-1), 429)
})
