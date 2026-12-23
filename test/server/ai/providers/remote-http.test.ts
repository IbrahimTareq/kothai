// Unit tests for the remote provider's HTTP layer, run against a real
// throwaway http server on localhost — no network, so the assertions cover
// genuine request/response handling. Only the test about Claude's own address
// mocks fetch, since localhost cannot stand in for it.
import { test, before, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http'
import {
  getJson,
  postJson,
  RemoteError,
  type RequestOptions,
} from '../../../../apps/server/ai/providers/remote-http.ts'

let server: Server
let base: string
let handler: RequestListener

before(async () => {
  server = createServer((req, res) => handler(req, res))
  await new Promise<void>(r => server.listen(0, () => r()))
  const addr = server.address()
  // Narrowed rather than asserted: listen(0) on TCP always yields an
  // AddressInfo, and anything else here should fail loudly at setup.
  if (addr === null || typeof addr === 'string') throw new Error(`expected a TCP address, got ${addr}`)
  base = `http://127.0.0.1:${addr.port}`
})

after(() => server.close())

// Every transient status here (429/500/timeout/refused) makes postJson retry
// with the real exponential backoff by default, which made this file alone
// cost 68s of the suite's wall time. Injected the same way
// remote-retry.test.ts proves out the retry loop itself.
const noSleep = async () => {}
const post = (path: string, body: unknown, opts: RequestOptions = {}) =>
  postJson(base, path, body, { sleep: noSleep, ...opts })

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  handler = (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
}

test('posts JSON and returns the parsed body', async () => {
  // Seeded rather than left null: `seen` is only ever written from the request
  // handler, and TypeScript cannot see across that closure — starting from an
  // empty record keeps the assertions below readable, and a handler that never
  // ran still fails them on the undefined fields.
  const seen: { url?: string; method?: string; headers: IncomingMessage['headers']; body?: unknown } = {
    headers: {},
  }
  handler = (req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => {
      Object.assign(seen, { url: req.url, method: req.method, headers: req.headers, body: JSON.parse(raw) })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: 1 }))
    })
  }
  const out = await post('/chat/completions', { model: 'm' }, { apiKey: 'sk-test' })
  assert.deepEqual(out, { ok: 1 })
  assert.equal(seen.url, '/chat/completions')
  assert.equal(seen.method, 'POST')
  assert.equal(seen.headers.authorization, 'Bearer sk-test')
  assert.deepEqual(seen.body, { model: 'm' })
})

test('omits the authorization header when no key is configured (Ollama needs none)', async () => {
  let auth: string | undefined = 'unset'
  handler = (req, res) => {
    auth = req.headers.authorization
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{}')
  }
  await post('/x', {})
  assert.equal(auth, undefined)
})

test('Claude is told the API version, and nobody else is', async () => {
  const sent: (string | null)[] = []
  const fetched = mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers).get('anthropic-version'))
    return new Response('{"data":[]}')
  })
  try {
    await getJson('https://api.anthropic.com/v1', '/models', { apiKey: 'sk-ant-test' })
    await getJson('https://api.openai.com/v1', '/models', { apiKey: 'sk-test' })
  } finally {
    fetched.mock.restore()
  }
  assert.deepEqual(sent, ['2026-10-21', null])
})

test('401 maps to a non-transient auth_failed error', async () => {
  reply(401, { error: 'bad key' })
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'auth_failed')
  assert.equal(e.transient, false)
})

test('403 also maps to auth_failed', async () => {
  reply(403, {})
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'auth_failed')
  assert.equal(e.transient, false)
})

test('404 maps to a non-transient model_not_found error', async () => {
  reply(404, { error: 'no such model' })
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'model_not_found')
  assert.equal(e.transient, false)
})

test('429 maps to a transient rate_limited error carrying Retry-After', async () => {
  reply(429, {}, { 'retry-after': '7' })
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'rate_limited')
  assert.equal(e.transient, true)
  assert.equal(e.retryAfterMs, 7000)
})

// OpenAI answers 429 both for a per-minute limit that clears on its own and
// for an account with no credit left, which never does. Only the body says
// which, and the message used to drop it.
test('a 429 keeps the endpoint’s explanation in its message', async () => {
  reply(429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota.' } })
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.match(e.message, /insufficient_quota/)
})

test('500 maps to a transient endpoint_error', async () => {
  reply(500, {})
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'endpoint_error')
  assert.equal(e.transient, true)
})

test('a timeout maps to a transient timeout error', async () => {
  handler = () => {} // never responds
  const e = await post('/x', {}, { timeoutMs: 50 }).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'timeout')
  assert.equal(e.transient, true)
})

test('a refused connection maps to endpoint_unreachable', async () => {
  const e = await postJson('http://127.0.0.1:1', '/x', {}, { timeoutMs: 500, sleep: noSleep }).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'endpoint_unreachable')
  assert.equal(e.transient, true)
})

test('a non-JSON success body maps to a transient bad_response error', async () => {
  handler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('not json')
  }
  const e = await post('/x', {}).catch(x => x)
  assert.ok(e instanceof RemoteError)
  assert.equal(e.code, 'bad_response')
})
