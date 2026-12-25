// A provider whose embedding models are not in its chat catalogue.
//
// OpenRouter is the case: GET /v1/models returns hundreds of chat models and
// not one embedding, while /v1/embeddings/models holds thirty-odd. Populating
// the embedding role's dropdown from the chat list there offers the user
// hundreds of models, every one of which is wrong for the role — and then
// warns that the correct id "is not listed by the endpoint".
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createRemoteProvider } from '../../../../apps/server/ai/providers/remote.ts'
import { listenOnLoopback } from '../../../helpers/http.ts'

type Route = (req: IncomingMessage, res: ServerResponse) => void

let server: Server
let base: string
let routes: Record<string, Route>
before(async () => {
  server = createServer((req, res) => {
    const fn = routes[req.url || '']
    if (!fn) {
      res.writeHead(404, { 'content-type': 'application/json' })
      return res.end('{}')
    }
    fn(req, res)
  })
  base = `http://127.0.0.1:${await listenOnLoopback(server)}/v1`
})
after(() => server.close())

const json =
  (body: unknown): Route =>
  (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
// The same endpoint, and the same catalogue entry, for every role.
const everyRole = (baseUrl: string, embeddingsPath = '') => {
  const one = { baseUrl, apiKey: null, embeddingsPath }
  return { llm: one, embed: one, vision: one, speech: one }
}
const ids = (list: string[]) => ({ data: list.map(id => ({ id })) })

beforeEach(() => {
  routes = {
    '/v1/models': json(ids(['chat-a', 'chat-b'])),
    '/v1/embeddings/models': json(ids(['vec-small', 'vec-large'])),
  }
})

test('without an embeddings path, every role shares the one catalogue', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base), models: {} })
  await p.init()
  const out = await p.listModels()
  assert.deepEqual(
    out.embed.map(o => o.key),
    ['chat-a', 'chat-b'],
  )
  assert.deepEqual(
    out.llm.map(o => o.key),
    ['chat-a', 'chat-b'],
  )
})

test('with one, the embedding role gets its own list and the others do not', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base, '/embeddings/models'), models: {} })
  await p.init()
  const out = await p.listModels()
  assert.deepEqual(
    out.embed.map(o => o.key),
    ['vec-small', 'vec-large'],
  )
  assert.deepEqual(
    out.llm.map(o => o.key),
    ['chat-a', 'chat-b'],
  )
  assert.deepEqual(
    out.vision.map(o => o.key),
    ['chat-a', 'chat-b'],
  )
})

test('a valid embedding id is not warned about just for missing the chat list', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base, '/embeddings/models'), models: {} })
  await p.init()
  assert.deepEqual(p.validateModel('embed', 'vec-small'), { ok: true })
})

test('an embedding id in neither list still only warns, never rejects', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base, '/embeddings/models'), models: {} })
  await p.init()
  const r = p.validateModel('embed', 'something-else')
  assert.equal(r.ok, true)
  assert.ok(r.warning, 'an unlisted id must carry a warning to show')
  assert.match(r.warning, /not listed/)
})

test('a chat id is still checked against the chat list', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base, '/embeddings/models'), models: {} })
  await p.init()
  assert.deepEqual(p.validateModel('llm', 'chat-a'), { ok: true })
  const embedInChat = p.validateModel('llm', 'vec-small')
  assert.ok(embedInChat.warning, 'an embedding id in the chat role must be warned about')
  assert.match(embedInChat.warning, /not listed/)
})

// The second probe is a nicety. If it fails the provider must still come up —
// the chat roles are unaffected, and the embedding field falls back to the
// behaviour it had before this existed.
test('a failing embeddings probe does not take the provider down with it', async () => {
  routes['/v1/embeddings/models'] = (_req, res) => {
    res.writeHead(500)
    res.end('nope')
  }
  const p = createRemoteProvider({ endpoints: everyRole(base, '/embeddings/models'), models: {} })
  await p.init()
  const out = await p.listModels()
  assert.deepEqual(
    out.llm.map(o => o.key),
    ['chat-a', 'chat-b'],
    'chat still works',
  )
  assert.deepEqual(
    out.embed.map(o => o.key),
    ['chat-a', 'chat-b'],
    'and embed falls back',
  )
})

test('the endpoint being down entirely is still one failure, not two', async () => {
  const p = createRemoteProvider({
    endpoints: everyRole('http://127.0.0.1:1/v1', '/embeddings/models'),
    models: { llm: 'x' },
  })
  await p.init()
  assert.equal(p.statusSnapshot().roles.llm.state, 'error')
})
