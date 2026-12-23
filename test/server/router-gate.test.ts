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
