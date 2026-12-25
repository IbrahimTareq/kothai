// Unit tests for the remote provider's request shaping and role gating,
// against a real throwaway http server.
import { test, after, beforeEach, mock } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { listenOnLoopback, record, records, text } from '../../../helpers/http.ts'
import type { RequestOptions } from '../../../../apps/server/ai/providers/remote-http.ts'
import { FeatureDisabledError } from '../../../../apps/server/ai/roles.ts'

// createRemoteProvider has no sleep hook of its own, so the retry-driven
// tests below (the dead-endpoint circuit test especially) paid the real
// exponential backoff on every attempt — 62s of the suite's 68s. Mocking the
// HTTP layer's own injectable `sleep` (remote-http.ts, already proven out by
// remote-retry.test.ts) removes the wait without touching retry semantics.
const realRemoteHttp = await import('../../../../apps/server/ai/providers/remote-http.ts')
const noSleep = async () => {}
mock.module('../../../../apps/server/ai/providers/remote-http.ts', {
  namedExports: {
    ...realRemoteHttp,
    postJson: (baseUrl: string, p: string, body: unknown, opts: RequestOptions = {}) =>
      realRemoteHttp.postJson(baseUrl, p, body, { ...opts, sleep: noSleep }),
    getJson: (baseUrl: string, p: string, opts: RequestOptions = {}) =>
      realRemoteHttp.getJson(baseUrl, p, { ...opts, sleep: noSleep }),
  },
})

const { createRemoteProvider } = await import('../../../../apps/server/ai/providers/remote.ts')
const { KEY_POINTS_PROMPT } = await import('../../../../apps/server/ai/points.ts')
const { EXTRACT_PROMPT } = await import('../../../../apps/server/ai/extract.ts')
const { RERANK_PROMPT } = await import('../../../../apps/server/ai/rerank.ts')

type Route = (req: IncomingMessage, res: ServerResponse, body: unknown) => void
let routes: Record<string, Route> = {}

// Listening at module scope rather than in before(): a server built inside a
// hook is `Server | undefined` for the rest of the file, and every route table
// below would have to re-prove it.
const server = createServer((req, res) => {
  let raw = ''
  req.on('data', c => (raw += c))
  req.on('end', () => {
    const fn = req.url ? routes[req.url] : undefined
    if (!fn) {
      res.writeHead(404, { 'content-type': 'application/json' })
      return res.end('{}')
    }
    fn(req, res, raw ? JSON.parse(raw) : null)
  })
})
const base = `http://127.0.0.1:${await listenOnLoopback(server)}`

after(() => server.close())

const okJson = (res: ServerResponse, body: unknown) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
const chatReply = (content: unknown) => ({ choices: [{ message: { content } }] })

beforeEach(() => {
  routes = { '/models': (_req, res) => okJson(res, { data: [{ id: 'llama3.2:3b' }, { id: 'nomic-embed-text' }] }) }
})

// One endpoint serving every role: what an install configured before roles
// could have endpoints of their own still is, and must behave exactly as it did.
const everyRole = (baseUrl: string, apiKey: string | null = null) => ({
  llm: { baseUrl, apiKey },
  embed: { baseUrl, apiKey },
  vision: { baseUrl, apiKey },
})

const make = (models = { llm: 'llama3.2:3b', embed: 'nomic-embed-text', vision: 'llava' }) =>
  createRemoteProvider({ endpoints: everyRole(base), models })

test('embedText posts to /embeddings and returns the vector', async () => {
  let seen: Record<string, unknown> = {}
  routes['/embeddings'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, { data: [{ embedding: [0.1, 0.2] }] })
  }
  const p = make()
  await p.init()
  assert.deepEqual(await p.embedText('hello'), [0.1, 0.2])
  assert.equal(seen.model, 'nomic-embed-text')
  assert.equal(seen.input, 'hello')
})

test('embedText prefixes query and document differently when the endpoint is serving EmbeddingGemma', async () => {
  // The prefix decision is keyed on the configured model NAME, because a
  // remote endpoint may be serving anything — see embed-input.ts's embedInput.
  let seen: Record<string, unknown> = {}
  routes['/embeddings'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, { data: [{ embedding: [1] }] })
  }
  const p = make({ llm: 'llama3.2:3b', embed: 'embeddinggemma:300m', vision: 'llava' })

  await p.embedText('brown butter pasta', { mode: 'query' })
  assert.equal(seen.input, 'task: search result | query: brown butter pasta')

  await p.embedText('brown butter pasta', { mode: 'document' })
  assert.equal(seen.input, 'title: none | text: brown butter pasta')

  await p.embedText('brown butter pasta')
  assert.equal(seen.input, 'title: none | text: brown butter pasta', 'document is the default')
})

test('embedText leaves input untouched for an endpoint serving a model that is not prompt-instructed', async () => {
  let seen: Record<string, unknown> = {}
  routes['/embeddings'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, { data: [{ embedding: [1] }] })
  }
  await make().embedText('brown butter pasta', { mode: 'query' }) // default model: nomic-embed-text
  assert.equal(seen.input, 'brown butter pasta')
})

test('embedText puts a title in front, clipped so it cannot push the text past the model’s batch', async () => {
  let seen: Record<string, unknown> = {}
  routes['/embeddings'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, { data: [{ embedding: [1] }] })
  }
  const p = make()
  await p.embedText('the paragraph', { title: 'Sourdough' })
  assert.equal(seen.input, 'Sourdough\nthe paragraph')

  await p.embedText('the paragraph', { title: 'ب'.repeat(2000) })
  assert.equal(seen.input, `${'ب'.repeat(100)}\nthe paragraph`)
})

test('embedText truncates very long input to a TOKEN budget', async () => {
  // A character cap cannot keep the request inside the model's fixed batch
  // size, because characters are not tokens — see embed-input.ts's clipToTokens.
  let seen: Record<string, unknown> = {}
  routes['/embeddings'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, { data: [{ embedding: [1] }] })
  }
  const p = make()
  await p.init()

  await p.embedText('x'.repeat(9000))
  const ascii = text(seen.input).length
  assert.ok(ascii > 2000 && ascii < 3400, `ASCII budget landed at ${ascii} chars`)

  // The same character count of non-Latin text costs far more per character,
  // so far fewer characters fit — which is the entire point.
  await p.embedText('م'.repeat(9000))
  const nonLatin = text(seen.input).length
  assert.ok(nonLatin < ascii / 3, `non-Latin budget landed at ${nonLatin} chars`)
})

test('an embedding that is not an array reads as absent', async () => {
  // A non-array embedding used to be handed straight back untouched, so a
  // string or an object from the endpoint travelled on as if it were a vector
  // and failed far from here, in whatever tried to store or compare it.
  routes['/embeddings'] = (_req, res) => okJson(res, { data: [{ embedding: 'not-a-vector' }] })
  const p = make()
  await p.init()
  assert.deepEqual(await p.embedText('hello'), [])
})

test('classify requests json_schema and normalises the result', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(
      res,
      chatReply(JSON.stringify({ type: 'link', category: 'Tech', title: 'T', summary: 'S', tags: ['a', 'instagram'] })),
    )
  }
  const p = make()
  await p.init()
  const out = await p.classify({ text: 'https://x.com', now: 'now' })
  assert.equal(record(seen.response_format).type, 'json_schema')
  assert.equal(seen.model, 'llama3.2:3b')
  assert.equal(out.type, 'link')
  assert.deepEqual(out.tags, ['a'], 'junk tag must be filtered by the shared normaliser')
})

test('classify sends a strict json_schema', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, chatReply(JSON.stringify({ type: 'link', category: 'Tech', title: 'T', summary: 'S', tags: [] })))
  }
  const p = make()
  await p.init()
  await p.classify({ text: 'https://x.com', now: 'now' })
  const jsonSchema = record(record(seen.response_format).json_schema)
  assert.equal(jsonSchema.strict, true)
  assert.equal(record(jsonSchema.schema).additionalProperties, false)
})

test('classify retries without json_schema when the endpoint rejects it', async () => {
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    bodies.push(record(body))
    if (bodies.length === 1) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'response_format unsupported' }))
    }
    okJson(res, chatReply(JSON.stringify({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: ['x'] })))
  }
  const p = make()
  await p.init()
  const out = await p.classify({ text: 'hi', now: 'now' })
  assert.equal(bodies.length, 2)
  assert.ok(!bodies[1].response_format, 'retry must drop response_format')
  assert.equal(out.type, 'link')
})

test('classify json_schema 400 does not open the circuit when plain retry succeeds', async () => {
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    bodies.push(record(body))
    if (bodies.length === 1) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'response_format unsupported' }))
    }
    okJson(res, chatReply(JSON.stringify({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] })))
  }
  const p = make()
  await p.init()
  await p.classify({ text: 'hi', now: 'now' })
  assert.equal(p.available(), true, 'circuit must stay closed after schema probe 400 + successful retry')
  assert.equal(p.statusSnapshot().aggregate.state, 'ready')
})

test('classify opens the circuit on a genuine failure, not just on the plain-prompt retry', async () => {
  // Regression: the json_schema probe attempt runs outside call() so its
  // "unsupported" 400 doesn't trip the breaker (see the test above) — but a
  // real outage (endpoint unreachable, auth failure, 5xx) must still count.
  // classify() is the backlog's dominant call, so if failures here never
  // reach the circuit, a dead endpoint never halts the enrich queue.
  const dead = createRemoteProvider({
    endpoints: everyRole('http://127.0.0.1:1'),
    models: { llm: 'm', embed: 'e', vision: 'v' },
  })
  await dead.init()
  for (let i = 0; i < 5; i++) {
    await dead.classify({ text: 'hi', now: 'now' }).catch(() => {})
  }
  assert.equal(dead.available(), false, 'circuit must open after repeated genuine classify failures')
})

test('classify falls back to heuristics when output is unparseable after the retry', async () => {
  routes['/chat/completions'] = (_req, res) => okJson(res, chatReply('sorry, I cannot'))
  const p = make()
  await p.init()
  const out = await p.classify({ text: 'https://youtube.com/watch?v=1', now: 'now' })
  assert.equal(out.type, 'video', 'heuristicType must supply the type')
  assert.equal(out.category, 'General')
})

// ---- reasoning off ---------------------------------------------------------
// A reasoning model bills its hidden reasoning as output tokens, and classify
// and vision keep only the answer. No one value is safe everywhere: gpt-4o-mini
// and gpt-4.1-mini reject the field outright, the gpt-5 originals want
// 'minimal', most others take 'none'. Each test names its own model because
// what a model accepts is remembered for the life of the process.
const reject = (res: ServerResponse, effort: unknown) => {
  res.writeHead(400, { 'content-type': 'application/json' })
  res.end(
    JSON.stringify({
      error: {
        message: `Unsupported value: 'reasoning_effort' does not support '${effort}' with this model.`,
        type: 'invalid_request_error',
      },
    }),
  )
}
const classified = chatReply(JSON.stringify({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] }))

test('classify and describeImage ask for no reasoning', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-img-'))
  const file = path.join(dir, 'a.png')
  writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    bodies.push(record(body))
    okJson(res, classified)
  }
  const p = make({ llm: 'thinks-a', embed: 'e', vision: 'sees-a' })
  await p.init()
  await p.classify({ text: 'hi', now: 'now' })
  await p.describeImage({ absPath: file })
  assert.deepEqual(
    bodies.map(b => b.reasoning_effort),
    ['none', 'none'],
  )
})

test('a model that rejects the field outright is asked without it, keeps json_schema, and is not probed again', async () => {
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    const b = record(body)
    bodies.push(b)
    if ('reasoning_effort' in b) return reject(res, b.reasoning_effort)
    okJson(res, classified)
  }
  const p = make({ llm: 'never-reasons', embed: 'e', vision: 'v' })
  await p.init()
  const out = await p.classify({ text: 'hi', now: 'now' })
  assert.equal(out.title, 'T')
  assert.deepEqual(
    bodies.map(b => b.reasoning_effort),
    ['none', 'minimal', 'low', undefined],
  )
  assert.equal(record(bodies[3].response_format).type, 'json_schema', 'the reasoning 400 is not a json_schema 400')
  assert.equal(p.available(), true, 'stepping down must not open the circuit')

  await p.classify({ text: 'again', now: 'now' })
  assert.equal(bodies.length, 5, 'the second call goes straight to what worked')
  assert.equal(bodies[4].reasoning_effort, undefined)
})

test("a model whose lowest setting is 'minimal' gets 'minimal' from then on", async () => {
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    const b = record(body)
    bodies.push(b)
    if (b.reasoning_effort === 'none') return reject(res, 'none')
    okJson(res, classified)
  }
  const p = make({ llm: 'gpt-5-ish', embed: 'e', vision: 'v' })
  await p.init()
  await p.classify({ text: 'hi', now: 'now' })
  await p.classify({ text: 'again', now: 'now' })
  assert.deepEqual(
    bodies.map(b => b.reasoning_effort),
    ['none', 'minimal', 'minimal'],
  )
})

test('describeImage inlines the file as a base64 data URL content part', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-img-'))
  const file = path.join(dir, 'a.png')
  writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, chatReply('a png'))
  }
  const p = make()
  await p.init()
  assert.equal(await p.describeImage({ absPath: file }), 'a png')
  const parts = records(records(seen.messages)[0].content)
  assert.equal(parts[0].type, 'text')
  assert.equal(parts[1].type, 'image_url')
  assert.match(text(record(parts[1].image_url).url), /^data:image\/png;base64,iVBORw==$/)
})

test('answer posts the shared system prompt and returns trimmed text', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, chatReply('  the answer  '))
  }
  const p = make()
  await p.init()
  const out = await p.answer({ question: 'q', contextNotes: [] })
  assert.equal(out, 'the answer')
  const messages = records(seen.messages)
  assert.match(text(messages[0].content), /personal notes app/)
  assert.match(text(messages[1].content), /QUESTION: q/)
})

test('an answer whose content is not a string reads as no text', async () => {
  // A content field that was truthy but not a string used to reach .trim() and
  // throw TypeError out of answer(), so one malformed reply from the endpoint
  // surfaced as a crash in this app rather than an empty answer.
  routes['/chat/completions'] = (_req, res) => okJson(res, { choices: [{ message: { content: { text: 'hi' } } }] })
  const p = make()
  await p.init()
  assert.equal(await p.answer({ question: 'q', contextNotes: [] }), '')
})

test('a role with no model name configured is disabled, not attempted', async () => {
  const p = createRemoteProvider({ endpoints: everyRole(base), models: { llm: 'm', embed: '', vision: '' } })
  await p.init()
  assert.equal(p.roleEnabled('embed'), false)
  assert.equal(p.roleEnabled('llm'), true)
  const e = await p.embedText('x').catch(x => x)
  // FeatureDisabledError, not RemoteError: a role that is off never reaches
  // the HTTP layer, so nothing maps a status code into a RemoteError.
  assert.ok(e instanceof FeatureDisabledError)
  assert.equal(e.code, 'embed_off')
})

test('no base URL at all means every role is disabled and init does not throw', async () => {
  // '' not null: remote.ts documents '' as the one falsy spelling for "no
  // endpoint configured", so every read of it stays a plain truthiness check.
  const p = createRemoteProvider({ endpoints: everyRole(''), models: { llm: 'm', embed: 'e', vision: 'v' } })
  await p.init()
  assert.equal(p.roleEnabled('llm'), false)
  assert.equal(p.statusSnapshot().aggregate.state, 'ready', 'no endpoint is AI-free mode, not an error')
})

// An embedding role off for want of an endpoint told the user to set
// KOTHAI_AI_BASE_URL — the shared URL, which embeddings borrowing Claude's
// never could use, and an env var on an install connected in Settings.
test('a role with no endpoint names its own variable, and Settings', async () => {
  const off = { baseUrl: '', apiKey: null }
  const p = createRemoteProvider({
    endpoints: { llm: { baseUrl: base, apiKey: null }, embed: off, vision: off },
    models: { llm: 'm', embed: 'e', vision: 'v' },
  })
  const embed = await p.embedText('x').catch(x => x)
  assert.ok(embed instanceof FeatureDisabledError)
  assert.match(embed.message, /KOTHAI_AI_EMBED_BASE_URL/)
  assert.match(embed.message, /Settings/)
  const vision = await p.describeImage({ absPath: '/nope.png' }).catch(x => x)
  assert.match(vision.message, /KOTHAI_AI_VISION_BASE_URL/)
})

test('an unreachable endpoint reports error in the aggregate but still serves the app', async () => {
  const p = createRemoteProvider({
    endpoints: everyRole('http://127.0.0.1:1'),
    models: { llm: 'm', embed: 'e', vision: 'v' },
  })
  await p.init()
  assert.equal(p.statusSnapshot().aggregate.state, 'error')
})

test('a non-transient failure opens the circuit and later calls fail fast without hitting the network', async () => {
  let hits = 0
  routes['/chat/completions'] = (_req, res) => {
    hits++
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end('{}')
  }
  const p = make()
  await p.init()
  await p.answer({ question: 'q', contextNotes: [] }).catch(() => {})
  assert.equal(hits, 1)
  const e = await p.answer({ question: 'q', contextNotes: [] }).catch(x => x)
  assert.equal(hits, 1, 'circuit must be open — no second request')
  // Also a FeatureDisabledError: an open circuit is refused by guard()
  // before any request is made — which is what 'no second request' means.
  assert.ok(e instanceof FeatureDisabledError)
  assert.equal(e.code, 'circuit_open')
  assert.equal(p.available(), false)
})

test('a model one role cannot use fails that role alone, not the whole endpoint', async () => {
  // Regression, from a Railway install: vision was pointed at llama3.2:3b, a
  // text-only model. Ollama answered every thumbnail with 400 "model does not
  // support multimodal requests", that opened the ONE endpoint-wide circuit,
  // and the same note's classify and embed then failed with "Inference
  // endpoint is unavailable" — so no note was ever tagged or embedded.
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-img-'))
  const file = path.join(dir, 'a.png')
  writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  let visionHits = 0
  routes['/chat/completions'] = (_req, res, body) => {
    if (record(body).model === 'llama3.2:3b-as-vision') {
      visionHits++
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify({ error: 'Multimodal data provided, but model does not support multimodal requests.' }),
      )
    }
    okJson(res, chatReply(JSON.stringify({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: ['x'] })))
  }
  routes['/embeddings'] = (_req, res) => okJson(res, { data: [{ embedding: [0.1] }] })
  const p = make({ llm: 'llama3.2:3b', embed: 'nomic-embed-text', vision: 'llama3.2:3b-as-vision' })
  await p.init()

  await p.describeImage({ absPath: file }).catch(() => {})
  const out = await p.classify({ text: 'hi', now: 'now' })
  assert.deepEqual(out.tags, ['x'], 'classify must still run after a vision 400')
  assert.deepEqual(await p.embedText('hi'), [0.1], 'embed must still run after a vision 400')

  // The broken role itself fails fast rather than re-sending every image.
  const e = await p.describeImage({ absPath: file }).catch(x => x)
  assert.equal(visionHits, 1)
  assert.ok(e instanceof FeatureDisabledError)
  // And says so where the user will look, without calling the endpoint down.
  const status = p.statusSnapshot()
  assert.equal(status.roles.vision.state, 'error')
  assert.match(status.roles.vision.message, /400/)
  assert.equal(status.roles.llm.state, 'ready')
  assert.equal(p.available(), true)
})

// A re-embed sweep met one note the endpoint rejected with 400 (too long, a
// character it refuses). That 400 opened the embed role at once, every later
// note in the sweep failed fast on the open circuit, and the library never
// finished moving off its old vectors. Counting 400s towards the threshold
// instead still stalled it at five refused notes in a row, which one import
// of one content type easily produces, at the same note on every boot.
test('once the embed model has worked, refused inputs never trip its breaker', async () => {
  let reject = false
  let hits = 0
  routes['/embeddings'] = (_req, res) => {
    hits++
    if (!reject) return okJson(res, { data: [{ embedding: [0.1] }] })
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'input too long' }))
  }
  const p = make({ llm: 'm', embed: 'nomic-embed-text', vision: '' })
  await p.init()

  assert.deepEqual(await p.embedText('good'), [0.1])
  reject = true
  for (let i = 0; i < 8; i++) await assert.rejects(() => p.embedText('bad'), { code: 'bad_request' })
  reject = false
  assert.deepEqual(await p.embedText('good'), [0.1], 'the next input still reaches the endpoint')
  assert.equal(hits, 10)
})

// The other half: a model that cannot embed at all (a chat model named for
// embeddings) 400s on every input and has never worked, so it still stops
// being called rather than be sent the whole library.
test('an embed model that has never worked trips its breaker after a run of 400s', async () => {
  let hits = 0
  routes['/embeddings'] = (_req, res) => {
    hits++
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not an embedding model' }))
  }
  const p = make({ llm: 'm', embed: 'llama3.2:3b', vision: '' })
  await p.init()

  await assert.rejects(() => p.embedText('a'), { code: 'bad_request' })
  assert.equal(hits, 1, 'one 400 alone does not open it')
  for (let i = 0; i < 4; i++) await p.embedText('a').catch(() => {})
  const e = await p.embedText('again').catch(x => x)
  assert.ok(e instanceof FeatureDisabledError)
  assert.equal(hits, 5)
})

test('validateModel accepts any name, warns on one the endpoint does not list, and reads blank as off', async () => {
  const p = make()
  await p.init()
  assert.deepEqual(p.validateModel('llm', 'llama3.2:3b'), { ok: true })
  const r = p.validateModel('llm', 'not-on-this-server')
  assert.equal(r.ok, true, 'must not reject — the endpoint list can be stale or unavailable')
  assert.ok(r.warning, 'a model the endpoint does not list must carry a warning')
  assert.match(r.warning, /not listed/)
  assert.deepEqual(p.validateModel('llm', ''), { ok: true }, 'blank is how an endpoint role is switched off')
})

test('listModels returns the endpoint catalogue for every role', async () => {
  const p = make()
  await p.init()
  const m = await p.listModels()
  assert.deepEqual(
    m.llm.map(x => x.key),
    ['llama3.2:3b', 'nomic-embed-text'],
  )
})

test('a malformed catalogue row is skipped, not allowed to fail the whole probe', async () => {
  // A null row used to throw on m.id inside init()'s catch-all, which logged it
  // as a probe failure: one bad row emptied the catalogue for every role and
  // reported the endpoint as down while it was answering perfectly well.
  routes['/models'] = (_req, res) => okJson(res, { data: [{ id: 'llama3.2:3b' }, null, { id: 'nomic-embed-text' }] })
  const p = make()
  await p.init()
  const m = await p.listModels()
  assert.deepEqual(
    m.llm.map(x => x.key),
    ['llama3.2:3b', 'nomic-embed-text'],
  )
  assert.equal(p.statusSnapshot().aggregate.state, 'ready', 'a bad row is not the endpoint being down')
})

test('an endpoint that had no models at boot is re-probed rather than cached as empty', async () => {
  // The Railway template boots Kothai in seconds beside an Ollama that spends
  // minutes pulling weights. init() saw an endpoint serving nothing, cached
  // that, and the model picker stayed empty until someone restarted the
  // container — there is no other path that re-probes.
  let pulled = false
  let hits = 0
  routes['/models'] = (_req, res) => {
    hits += 1
    okJson(res, { data: pulled ? [{ id: 'llama3.2:3b' }, { id: 'nomic-embed-text' }] : [] })
  }
  const p = make()
  await p.init()
  assert.deepEqual((await p.listModels()).llm, [], 'still pulling — nothing to offer yet')
  assert.equal(hits, 2, 'an empty catalogue is asked again, not trusted')

  pulled = true
  assert.deepEqual(
    (await p.listModels()).llm.map(x => x.key),
    ['llama3.2:3b', 'nomic-embed-text'],
    'the pull finished, and reading the list again must find it — without a restart',
  )
  await p.listModels()
  assert.equal(hits, 3, 'a filled catalogue is served from cache')
})

// ---- roles on endpoints of their own -------------------------------------

// A second throwaway endpoint, for the tests that send one role elsewhere. It
// keeps every request's path and Authorization header, which is all they ask.
async function otherEndpoint(t: TestContext, reply: (res: ServerResponse) => void) {
  const seen: { url: string; authorization: string | undefined }[] = []
  const s = createServer((req, res) => {
    seen.push({ url: req.url || '', authorization: req.headers.authorization })
    req.resume()
    req.on('end', () => reply(res))
  })
  const url = `http://127.0.0.1:${await listenOnLoopback(s)}`
  t.after(() => s.close())
  return { url, seen }
}

const MODELS = { llm: 'llama3.2:3b', embed: 'nomic-embed-text', vision: 'llava' }
const classifyReply = chatReply(JSON.stringify({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: ['x'] }))

test('embed calls go to the embed endpoint', async t => {
  const e = await otherEndpoint(t, res => okJson(res, { data: [{ embedding: [1] }] }))
  const hitsOnA: string[] = []
  routes['/embeddings'] = (req, res) => {
    hitsOnA.push(req.url || '')
    okJson(res, { data: [{ embedding: [0] }] })
  }
  routes['/chat/completions'] = (req, res) => {
    hitsOnA.push(req.url || '')
    okJson(res, classifyReply)
  }
  const p = createRemoteProvider({
    endpoints: { ...everyRole(base), embed: { baseUrl: e.url, apiKey: null } },
    models: MODELS,
  })
  await p.init()
  assert.deepEqual(await p.embedText('x'), [1])
  assert.ok(
    e.seen.some(r => r.url === '/embeddings'),
    'the embed endpoint was asked',
  )
  assert.deepEqual(hitsOnA, [], 'the llm endpoint was not')
  await p.classify({ text: 'hi', now: 'now' })
  assert.deepEqual(hitsOnA, ['/chat/completions'])
})

test('a failing embed endpoint does not stop classify', async t => {
  const e = await otherEndpoint(t, res => {
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end('{}')
  })
  routes['/chat/completions'] = (_req, res) => okJson(res, classifyReply)
  const p = createRemoteProvider({
    endpoints: { ...everyRole(base), embed: { baseUrl: e.url, apiKey: null } },
    models: MODELS,
  })
  await p.init()
  for (let i = 0; i < 6; i++) await p.embedText('x').catch(() => {})
  const out = await p.classify({ text: 'hi', now: 'now' })
  assert.deepEqual(out.tags, ['x'])
  const status = p.statusSnapshot()
  assert.equal(status.roles.embed.state, 'error')
  assert.equal(status.roles.llm.state, 'ready')
})

test('roles sharing an endpoint share one probe', async () => {
  let probes = 0
  routes['/models'] = (_req, res) => {
    probes++
    okJson(res, { data: [{ id: 'llama3.2:3b' }] })
  }
  await make().init()
  assert.equal(probes, 1)
})

test('an embed endpoint with no key sends no Authorization header', async t => {
  const e = await otherEndpoint(t, res => okJson(res, { data: [{ embedding: [1] }] }))
  const p = createRemoteProvider({
    endpoints: { ...everyRole(base, 'llm-secret'), embed: { baseUrl: e.url, apiKey: null } },
    models: MODELS,
  })
  await p.init()
  await p.embedText('x')
  assert.ok(e.seen.length > 0)
  assert.ok(
    e.seen.every(r => r.authorization === undefined),
    'the llm key must not reach the embed endpoint',
  )
})

test('keyPoints asks the language model with as little reasoning as it allows, and reads lines', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, chatReply('- One.\n- Two.\n- Three.'))
  }
  const p = make()
  assert.deepEqual(await p.keyPoints('the text'), ['One.', 'Two.', 'Three.'])
  assert.deepEqual(
    [seen.model, seen.reasoning_effort, seen.messages],
    [
      'llama3.2:3b',
      'none',
      [
        { role: 'system', content: KEY_POINTS_PROMPT },
        { role: 'user', content: 'the text' },
      ],
    ],
  )
})

test('rerank sends the prompt, the question and the numbered list, with reasoning off', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, chatReply('2, 9, 1')) // 9 was never listed
  }
  const p = make()
  const candidates = [
    { n: 1, title: 'Bread', text: 'Proof overnight.' },
    { n: 2, title: 'Pasta', text: 'Brown the butter.' },
  ]
  assert.deepEqual(await p.rerank('butter?', candidates), [2, 1])
  assert.deepEqual(
    [seen.model, seen.reasoning_effort, seen.messages],
    [
      'llama3.2:3b',
      'none',
      [
        { role: 'system', content: RERANK_PROMPT },
        {
          role: 'user',
          content: 'Question: butter?\n\nPassages:\n[1] Bread: Proof overnight.\n[2] Pasta: Brown the butter.',
        },
      ],
    ],
  )
})

test('rerank does not retry a 5xx: someone is waiting, and search order answers instead', async () => {
  let asked = 0
  routes['/chat/completions'] = (_req, res) => {
    asked++
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end('{}')
  }
  await assert.rejects(make().rerank('butter?', [{ n: 1, title: 'Pasta', text: 'Brown the butter.' }]))
  assert.equal(asked, 1)
})

// Re-rank failures count on the endpoint's breaker like any call's. In Ask the
// answer that follows each re-rank resets it, so only five failures with no
// success between them (five MCP searches in a row) open it, and Ask's answer
// is then refused too, for the cooldown.
test('re-rank failures open the endpoint breaker only with no success between them', async () => {
  let failing = true
  routes['/chat/completions'] = (_req, res) => {
    if (!failing) return okJson(res, chatReply('fine'))
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end('{}')
  }
  const p = make()
  const rerank = () => p.rerank('q', [{ n: 1, title: 'T', text: 'x' }]).catch(e => e)
  const answered = async () => {
    failing = false
    await p.answer({ question: 'q', contextNotes: [] })
    failing = true
  }
  for (let i = 0; i < 8; i++) {
    await rerank()
    await answered()
  }
  for (let i = 0; i < 5; i++) await rerank()
  const e = await p.answer({ question: 'q', contextNotes: [] }).catch(x => x)
  assert.ok(e instanceof FeatureDisabledError)
  assert.equal(e.code, 'circuit_open')
})

// ---- extract ----------------------------------------------------------------

const extractReply = chatReply(JSON.stringify({ items: [], imageText: 'KUNAFA' }))

test('extract sends every picture at low detail, labelled, with the json_schema', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-extract-'))
  const cover = path.join(dir, 'cover.jpg')
  const frame = path.join(dir, 'frame.png')
  writeFileSync(cover, Buffer.from([0xff, 0xd8]))
  writeFileSync(frame, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, extractReply)
  }
  const p = make()
  await p.init()
  const out = await p.extract({
    text: 'the caption',
    pictures: [
      { absPath: cover, label: 'Cover' },
      { absPath: frame, label: 'Frame 4 at 0:08', frame: 4 },
    ],
  })
  assert.deepEqual(out, { items: [], imageText: 'KUNAFA' })
  assert.equal(seen.model, 'llava')
  assert.equal(seen.reasoning_effort, 'none')
  const jsonSchema = record(record(seen.response_format).json_schema)
  assert.equal(jsonSchema.name, 'extraction')
  assert.equal(jsonSchema.strict, true)
  const parts = records(records(seen.messages)[1].content)
  assert.deepEqual(
    parts.map(p =>
      p.type === 'text' ? text(p.text) : `${record(p.image_url).detail} ${text(record(p.image_url).url)}`,
    ),
    [
      'the caption',
      'Cover',
      'low data:image/jpeg;base64,/9g=',
      'Frame 4 at 0:08',
      'low data:image/png;base64,iVBORw==',
    ],
  )
})

test('extract with no pictures goes to the llm role, not vision', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, extractReply)
  }
  const p = make()
  await p.init()
  await p.extract({ text: '', pictures: [] })
  assert.equal(seen.model, 'llama3.2:3b')
  assert.deepEqual(records(seen.messages)[1].content, [{ type: 'text', text: '(no text)' }])
})

test('extract with pictures but no vision model reads the text alone on the llm role, and writes no imageText', async () => {
  let seen: Record<string, unknown> = {}
  routes['/chat/completions'] = (_req, res, body) => {
    seen = record(body)
    okJson(res, extractReply)
  }
  const p = make({ llm: 'llama3.2:3b', embed: 'nomic-embed-text', vision: '' })
  await p.init()
  const out = await p.extract({ text: 'caption', pictures: [{ absPath: '/nope.png', label: 'Cover' }] })
  assert.equal(seen.model, 'llama3.2:3b')
  assert.deepEqual(records(seen.messages)[1].content, [{ type: 'text', text: 'caption' }])
  assert.equal(out.imageText, null, 'a text model was shown no pictures')
})

test('extract retries once without json_schema on a 400', async () => {
  const bodies: Record<string, unknown>[] = []
  routes['/chat/completions'] = (_req, res, body) => {
    bodies.push(record(body))
    if (bodies.length === 1) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'response_format unsupported' }))
    }
    okJson(
      res,
      chatReply(
        '```json\n{"items":[{"kind":"book","name":"Grumpy Monkey","seen_in":"pictures","frame":null}],"imageText":"a sign"}\n```',
      ),
    )
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-extract-'))
  const cover = path.join(dir, 'cover.png')
  writeFileSync(cover, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const p = make()
  await p.init()
  const out = await p.extract({ text: 'hi', pictures: [{ absPath: cover, label: 'Cover' }] })
  assert.equal(bodies.length, 2)
  assert.ok(!bodies[1].response_format, 'retry must drop response_format')
  // Without the schema, the system prompt is the only thing telling the model the shape.
  assert.deepEqual(records(bodies[1].messages)[0], { role: 'system', content: EXTRACT_PROMPT })
  assert.match(EXTRACT_PROMPT, /Return JSON only, no other text, in this shape: \{"items":\[\{"kind"/)
  assert.deepEqual(
    out.items.map(i => i.name),
    ['Grumpy Monkey'],
  )
  assert.equal(out.imageText, 'a sign')
  assert.equal(p.available(), true, 'the schema 400 must not open the circuit')
})
