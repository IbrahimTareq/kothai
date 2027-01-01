// Every route is behind the gate. Read from the table itself, so a route added
// later cannot be missed here.
import test from 'node:test'
import assert from 'node:assert/strict'

const { open, routes } = await import('../../apps/server/router.ts')
const { call } = await import('../helpers/call.ts')
const { addMember, fresh, u } = await import('../helpers/library.ts')
const { createKey, startSession } = await import('../../apps/server/accounts/index.ts')
const { COOKIE_NAME } = await import('../../apps/server/lib/auth.ts')
const lib = await import('../helpers/library.ts')
const { initProvider } = await import('../../apps/server/ai/index.ts')
const { provider } = await import('../helpers/providers.ts')
const { db } = await import('../../apps/server/core/db/open.ts')
const { listenOnLoopback, record } = await import('../helpers/http.ts')
const { createServer } = await import('../../apps/server/router.ts')
const { connect } = await import('node:net')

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
    'This key can only save links, notes and files, with POST /api/v1/items. It cannot read anything.',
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

// Passing the gate is anything but the gate's own refusal: the connector's
// answer to an empty body is its own.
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
  await tryEach(bearer(token), (m, p) => m === 'POST' && p.startsWith('/mcp'))
  const r = await call('GET', '/', undefined, bearer(token))
  assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], 'GET /')
})

// Streamable HTTP has a server without a GET stream answer 405. The SDK client
// sends that GET right after `initialize`, and a 401 there can send a client
// with OAuth support off to sign in.
test('an mcp key is told /mcp has no GET or DELETE', async () => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  for (const method of ['GET', 'DELETE'])
    for (const [path, headers] of [
      ['/mcp', bearer(token)],
      [`/mcp/${token}`, nobody],
    ] as const) {
      const r = await call(method, path, undefined, headers)
      assert.deepEqual([r.status, r.body.code], [405, 'method_not_allowed'], `${method} ${path}`)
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

// The secret address is the key. Nothing logs req.url; this keeps it so once
// the connector can fail. A tool that throws (SQLite, a bug) is turned into a
// tool result by the SDK, and printed nothing at all until the connector logged
// it: here the word index is gone, so the search genuinely throws.
test('a failing /mcp request is logged without its token', async t => {
  fresh()
  const { token } = createKey(lib.u || u, 'Claude', 'mcp')
  const full = createKey(lib.u || u, 'Script', 'full').token
  db().exec('DROP TABLE passage_words')
  const printed: string[] = []
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, name, (...args: unknown[]) => printed.push(args.map(a => String(a)).join(' ')))
  const broken = await call(
    'POST',
    `/mcp/${token}`,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'lisbon' } } },
    { ...nobody, accept: 'application/json, text/event-stream' },
  )
  await call('POST', `/mcp/${token}`, 'not json', nobody)
  await call('GET', `/mcp/${token}`, undefined, nobody)
  await call('POST', `/mcp/${full}`, {}, nobody)
  // Node's parser lets through a Host no URL can be made of. Built into the
  // request the transport reads, it threw with the whole address, key and all,
  // into the log and the 500's body.
  const badHosts = [await rawPost(`/mcp/${token}`, 'h:99999'), await rawPost(`/mcp/${token}`, 'a b')]
  t.mock.restoreAll()
  for (const answer of badHosts) assert.ok(!answer.includes(token), answer)
  assert.equal(record(broken.body.result).isError, true)
  assert.ok(
    printed.some(line => line.startsWith('[mcp]') && line.includes('passage_words')),
    printed.join('\n'),
  )
  assert.deepEqual(
    printed.filter(line => line.includes(token) || line.includes(full)),
    [],
  )
})

// A request with a Host of our choosing: fetch always sends the real one. The
// whole answer, status line, headers and body.
async function rawPost(path: string, host: string): Promise<string> {
  const server = createServer()
  const port = await listenOnLoopback(server)
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  try {
    return await new Promise<string>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () =>
        socket.end(
          `POST ${path} HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/json\r\n` +
            `Accept: application/json, text/event-stream\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
        ),
      )
      let answer = ''
      socket.on('data', chunk => {
        answer += chunk
      })
      socket.on('end', () => resolve(answer))
      socket.on('error', reject)
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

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
      'POST /api/v1/invites/accept',
      'GET /reset',
      'GET /join',
      'GET /connect',
    ],
  )
})

// Someone the owner invited adds, edits and deletes like the owner. These are what
// they may not do; letting them do one is a decision, so it changes this list.
test('what only the owner may do', async () => {
  const only = routes.filter(([, , , who]) => who === 'owner')
  assert.deepEqual(
    only.map(([method, path]) => `${method} ${path}`),
    [
      'GET /api/v1/members',
      'DELETE /api/v1/members/:id',
      'POST /api/v1/invites',
      'DELETE /api/v1/invites/:id',
      'DELETE /api/v1/trash',
      'GET /api/v1/settings',
      'PATCH /api/v1/settings',
      'PUT /api/v1/settings/ai',
      'DELETE /api/v1/settings/ai',
      'GET /api/v1/settings/ai/ollama',
      'GET /api/v1/usage',
      'POST /api/v1/jobs/relabel-all',
      'POST /api/v1/jobs/read-saved',
      'GET /api/v1/export',
      'GET /api/v1/backups',
      'PATCH /api/v1/backups',
      'GET /api/v1/backups/now',
      'GET /api/v1/backups/:name',
      'POST /api/v1/restore',
      'POST /api/v1/wipe',
    ],
  )
  fresh()
  const id = addMember('anna@example.com')
  // A browser of theirs, and a full key, which can do no more than its owner.
  for (const as of [{ cookie: `${COOKIE_NAME}=${startSession(id)}` }, bearer(createKey(id, 'Script', 'full').token)])
    for (const [method, path] of only) {
      const r = await call(method, path.replace(/:\w+/g, 'x'), method === 'GET' ? undefined : {}, as)
      assert.deepEqual([r.status, r.body.code], [403, 'owner_only'], `${method} ${path}`)
    }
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
