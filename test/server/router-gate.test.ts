// Every route is behind the gate. Read from the table itself, so a route added
// later cannot be missed here.
import test from 'node:test'
import assert from 'node:assert/strict'

const { open, routes } = await import('../../apps/server/router.ts')
const { call } = await import('../helpers/call.ts')
const { fresh, u } = await import('../helpers/library.ts')
const { createKey } = await import('../../apps/server/accounts/index.ts')
const lib = await import('../helpers/library.ts')
const { initProvider } = await import('../../apps/server/ai/index.ts')
const { provider } = await import('../helpers/providers.ts')

// A save asks which models are on, as the server does before it listens. None is.
await initProvider({}, { load: () => provider() })

const tryEach = async (headers: Record<string, string>, skip: (method: string, path: string) => boolean) => {
  for (const [method, path] of routes) {
    if (skip(method, path)) continue
    const r = await call(method, path.replace(/:\w+/g, 'x'), method === 'GET' ? undefined : {}, headers)
    assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], `${method} ${path}`)
  }
}

test('no route answers without a session', async () => {
  fresh()
  assert.ok(routes.length > 40)
  await tryEach({ cookie: '' }, () => false)
})

test('a save-only key opens saving and no other route', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Shortcut', 'save')
  await tryEach({ authorization: `Bearer ${token}` }, (m, p) => m === 'POST' && p === '/api/v1/items')
})

// It said the key saved links only after it saved notes, images and PDFs too.
test('a save-only key refused elsewhere is told what it can do', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Shortcut', 'save')
  const r = await call('GET', '/api/v1/items', undefined, { authorization: `Bearer ${token}` })
  assert.equal(
    r.body.error,
    'This key can only save links, notes, images and PDFs, with POST /api/v1/items. It cannot read anything.',
  )
})

// A leaked save key must not read the card it saved: its note, tags or
// summary. It learns only that the link was saved (items-route.test.ts).
test('a save-only key gets back an id and nothing it could read', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Shortcut', 'save')
  const key = { authorization: `Bearer ${token}`, 'X-Kothai-Client-Id': 'shortcut-1' }
  for (const alreadySaved of [false, true]) {
    const r = await call('POST', '/api/v1/items', { url: 'https://example.com/a', note: 'private' }, key)
    assert.equal(r.status, 200)
    assert.deepEqual(Object.keys(r.body).sort(), ['alreadySaved', 'id'])
    assert.equal(r.body.alreadySaved, alreadySaved)
  }
})

// The connector (Task 15) is not built yet, so passing the gate is anything but
// the gate's own refusal: today an unrouted POST's 405.
const passesGate = (r: { status: number; body: Record<string, unknown> }) =>
  r.status !== 401 && r.body.code !== 'auth_required'
const nobody = { cookie: '' }
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

test('an mcp key opens /mcp by header and by path', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  for (const [path, headers] of [
    ['/mcp', bearer(token)],
    [`/mcp/${token}`, nobody],
  ] as const) {
    const r = await call('POST', path, {}, headers)
    assert.ok(passesGate(r), `${path}: ${r.status} ${r.body.code}`)
  }
})

// An mcp key sits in an assistant's settings, or in an address pasted into
// claude.ai. A leak should cost what the connector can do (search, fetch),
// never a write, a wipe, or a full key minted at /api/v1/keys.
test('an mcp key is refused everywhere else', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  await tryEach(bearer(token), () => false)
  for (const [method, path] of [
    ['GET', '/'],
    ['GET', '/mcp'],
    ['GET', `/mcp/${token}`],
  ]) {
    const r = await call(method, path, undefined, method === 'GET' && path === `/mcp/${token}` ? nobody : bearer(token))
    assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], `${method} ${path}`)
  }
})

test("a full key's token in the path is refused", async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Script', 'full')
  const r = await call('POST', `/mcp/${token}`, {}, nobody)
  assert.deepEqual([r.status, r.body.code], [401, 'auth_required'])
})

// Read from one path only, or any route taking an :id would read a token.
test('a token in any other path is not read', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  for (const path of [`/api/v1/items/${token}`, `/mcp/${token}/x`, `/mcp/x/${token}`]) {
    const r = await call('POST', path, {}, nobody)
    assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], path)
  }
})

test('a save key cannot reach /mcp', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Shortcut', 'save')
  for (const [path, headers] of [
    ['/mcp', bearer(token)],
    [`/mcp/${token}`, nobody],
  ] as const) {
    const r = await call('POST', path, {}, headers)
    assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], path)
  }
})

// The secret address is the key. Nothing logs req.url today; this keeps it so
// once the connector exists and can fail.
test('a failing /mcp request does not log its token', async t => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  const full = createKey(lib.u || u, 'Script', 'full').token
  const printed: string[] = []
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, name, (...args: unknown[]) => printed.push(args.map(a => String(a)).join(' ')))
  await call('POST', `/mcp/${token}`, 'not json', nobody)
  await call('GET', `/mcp/${token}`, undefined, nobody)
  await call('POST', `/mcp/${full}`, {}, nobody)
  t.mock.restoreAll()
  assert.deepEqual(
    printed.filter(line => line.includes(token) || line.includes(full)),
    [],
  )
})

// The ways in are the only rows answered with nobody signed in. Adding one is a
// decision about who may reach what, so it has to change this line too.
test('only the ways in sit in front of the gate', () => {
  assert.deepEqual(
    open.map(([method, path]) => `${method} ${path}`),
    [
      'POST /api/v1/setup',
      'POST /api/v1/sessions',
      'POST /api/v1/password',
      'POST /api/v1/phone-codes/use',
      'GET /reset',
      'GET /connect',
    ],
  )
})

// whoIs is the one answer to "who is asking". A second reader of these headers
// is a second answer, which is how a gate gets bypassed.
test('nothing but whoIs reads the Cookie or Authorization header', async () => {
  const { readdirSync, readFileSync } = await import('node:fs')
  const path = await import('node:path')
  const root = path.join(import.meta.dirname, '..', '..', 'apps', 'server')
  const readers = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    f =>
      f.endsWith('.ts') &&
      // `headers.cookie`, `headers['cookie']`, `headers["cookie"]`, and
      // `const { cookie } = req.headers`.
      /headers\s*(\.|\[\s*['"`])(cookie|authorization)\b|\{[^}]*\b(cookie|authorization)\b[^}]*\}\s*=\s*[\w.]*headers\b/i.test(
        readFileSync(path.join(root, f), 'utf8'),
      ),
  )
  assert.deepEqual(readers, [path.join('accounts', 'index.ts')])
})
