// Connecting an AI service, in first run and in Settings: a key is recognised,
// tried once and saved with the models to use. The key goes to the credential
// file, never SQLite, and the running server follows without a restart.
//
// The network is a stand-in for fetch, so these see exactly which company was
// sent what.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _reset, initProvider, roleEnabled } from '../../../apps/server/ai/index.ts'
import {
  handleClearEndpoint,
  handleConnectAi,
  handleFindOllama,
  handleGetSettings,
  handleSaveSettings,
} from '../../../apps/server/routes/settings.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { stopJobs } from '../../../apps/server/core/jobs.ts'
import { db, ownerId as me } from '../../../apps/server/core/db/open.ts'
import { queue } from '../../../apps/server/core/db/jobs.ts'
import { startWork } from '../../../apps/server/understand/index.ts'
import { fresh, jobs, save, u } from '../../helpers/library.ts'
import { setAiCredentials, getAiConfig } from '../../../apps/server/config.ts'
import { readCredentials, writeCredentials } from '../../../apps/server/data/credentials.ts'
import { mockReq, mockRes, record, records } from '../../helpers/http.ts'
import { provider } from '../../helpers/providers.ts'
import { modelsForEnv } from '../../../apps/server/ai/connect.ts'

const dir = () => mkdtempSync(path.join(tmpdir(), 'kothai-ai-'))

// Every request that left, and who answers. By default every service works.
const sent: { url: string; key: string | null; model: string | null }[] = []
let listed: Record<string, string[] | null> = {} // address → its models; null when nobody is there
let refuse: { status: number; body: unknown; only?: string } | null = null
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const form = init?.body instanceof FormData ? Object.fromEntries(init.body) : null
  const body = form ?? (init?.body ? JSON.parse(String(init.body)) : {})
  const auth = new Headers(init?.headers).get('authorization')
  sent.push({ url: input, key: auth?.replace('Bearer ', '') ?? null, model: body.model ?? null })
  const [, base, route] =
    /^(.*?)(\/models|\/embeddings\/models|\/embeddings|\/chat\/completions|\/audio\/transcriptions)$/.exec(input) ?? []
  if (base === undefined || listed[base] === null) throw new TypeError('fetch failed')
  if (route.endsWith('/models')) return Response.json({ data: (listed[base] ?? []).map(id => ({ id })) })
  if (refuse && (!refuse.only || refuse.only === body.model))
    return Response.json(refuse.body, { status: refuse.status })
  if (form) return Response.json({ text: '' })
  return Response.json(
    route === '/embeddings' ? { data: [{ embedding: [1] }] } : { choices: [{ message: { content: 'ok' } }] },
  )
}) as typeof globalThis.fetch
const tried = () => sent.filter(s => s.model !== null)

const OPENAI = 'https://api.openai.com/v1'
const OPENROUTER = 'https://openrouter.ai/api/v1'
const CLAUDE = 'https://api.anthropic.com/v1'
const OLLAMA = 'http://ollama:11434/v1'
const HOST_OLLAMA = 'http://host.docker.internal:11434/v1'
const MINE = 'http://10.0.0.5:8000/v1'

// How many passages were embedded. Not the questions the floor is measured
// with (find/floor.ts), which are asked as queries once a library is indexed.
let embeds = 0
const load = () =>
  provider({
    // On when it has an address, as the real one is.
    roleEnabled: role => getAiConfig().roles[role].baseUrl !== null && settings.get(u)[role] !== '',
    embedText: async (_text, opts) => {
      if (opts?.mode !== 'query') embeds++
      return [1]
    },
  })
// Runs all the indexing that is due.
async function drain() {
  startWork()
  while (db().prepare('SELECT 1 FROM jobs LIMIT 1').get()) await new Promise(r => setTimeout(r, 2))
  await stopJobs()
}
// One saved item, with its vector from the endpoint connected now.
async function indexed() {
  const { id } = save({ title: 'Brown butter pasta' })
  queue(u, id, 'index', { priority: 10, reason: 'save' })
  await drain()
  embeds = 0
}

type Handler = typeof handleConnectAi
const send = async (handler: Handler, body: unknown, d: string) => {
  const { res, sent: got } = mockRes()
  await handler(me(), mockReq({ body: JSON.stringify(body) }), res, { dir: d, load })
  return { status: got.code, body: got.json() }
}
const connect = (body: unknown, d: string) => send(handleConnectAi, body, d)
const clear = (body: unknown, d: string) => send(handleClearEndpoint, body, d)

type Stored = Parameters<typeof writeCredentials>[0]
// An install already connected, past first run.
const connected = async (creds: Stored, models: Record<string, string>) => {
  const d = dir()
  writeCredentials(creds, d)
  setAiCredentials(readCredentials(d))
  settings.save(u, { configured: true, models })
  await initProvider({}, { load })
  return d
}
const onOpenAi = () =>
  connected(
    { baseUrl: OPENAI, apiKey: 'sk-proj-old', providerId: 'openai' },
    { llm: 'gpt-6-luna', embed: 'text-embedding-3-small', vision: 'gpt-6-luna' },
  )
const onClaude = () =>
  connected(
    { baseUrl: CLAUDE, apiKey: 'sk-ant-1', providerId: 'claude' },
    { llm: 'claude-haiku-5-5', embed: '', vision: 'claude-haiku-5-5' },
  )

beforeEach(async () => {
  embeds = 0
  sent.length = 0
  listed = {}
  refuse = null
  fresh()
  _reset()
  setAiCredentials(null)
})

// ---- first run ---------------------------------------------------------------

test('pasting a key connects its service, names the models and ends first run', async () => {
  const d = dir()
  await initProvider({}, { load })
  const r = await connect({ key: '  sk-proj-abc\n' }, d)
  assert.deepEqual([r.status, r.body], [200, { provider: 'OpenAI', pictures: true, search: true, missing: [] }])
  assert.deepEqual(tried(), [{ url: `${OPENAI}/chat/completions`, key: 'sk-proj-abc', model: 'gpt-6-luna' }])
  assert.deepEqual(readCredentials(d), { baseUrl: OPENAI, apiKey: 'sk-proj-abc', providerId: 'openai' })
  assert.equal(getAiConfig().roles.llm.baseUrl, OPENAI, 'the running process uses it now')
  assert.deepEqual(settings.get(u), {
    llm: 'gpt-6-luna',
    embed: 'text-embedding-3-small',
    vision: 'gpt-6-luna',
    speech: 'gpt-transcribe',
  })
  assert.equal(settings.isConfigured(u), true)
  assert.equal(statSync(path.join(d, 'credentials.json')).mode & 0o777, 0o600)
})

// The promise the key field makes: a key goes to the service it belongs to and
// nobody else.
test('a key nobody recognises leaves this machine only once the person says whose it is', async () => {
  const d = dir()
  await initProvider({}, { load })
  const r = await connect({ key: 'sk-older-form' }, d)
  assert.deepEqual([r.status, r.body.code], [400, 'unknown_key'])
  assert.equal(sent.length, 0, 'nothing left')
  const told = await connect({ key: 'sk-older-form', providerId: 'openai' }, d)
  assert.equal(told.status, 200)
  assert.deepEqual([...new Set(sent.map(s => new URL(s.url).host))], ['api.openai.com'])
})

test('a key that does not work saves nothing and leaves first run open', async () => {
  const d = dir()
  await initProvider({}, { load })
  refuse = { status: 429, body: { error: { code: 'insufficient_quota' } } }
  const r = await connect({ key: 'sk-proj-poor' }, d)
  assert.deepEqual([r.status, r.body.code], [400, 'no_credit'])
  assert.ok(!JSON.stringify(r.body).includes('sk-proj-poor'))
  assert.equal(existsSync(path.join(d, 'credentials.json')), false)
  assert.equal(settings.isConfigured(u), false)
})

test('skipping ends first run with every role off', async () => {
  await initProvider({}, { load })
  const r = await send(handleSaveSettings, { configured: true }, dir())
  assert.equal(r.status, 200)
  assert.equal(settings.isConfigured(u), true)
  assert.deepEqual(settings.get(u), { llm: '', embed: '', vision: '', speech: '' })
  assert.deepEqual(sent, [])
})

// It said "AI is set up already" and left every role off, with nothing to say so.
test('an endpoint set by the environment that is down is picked for later, and said', async t => {
  process.env.KOTHAI_AI_BASE_URL = MINE
  t.after(() => delete process.env.KOTHAI_AI_BASE_URL)
  listed[MINE] = null
  await initProvider({}, { load })
  const r = await send(handleSaveSettings, { configured: true }, dir())
  assert.deepEqual(r.body.models, { llm: '', embed: '', vision: '', speech: '' }, 'first run can see that AI is off')
  // At the next start it is asked again.
  listed[MINE] = ['qwen3:8b']
  assert.deepEqual(await modelsForEnv(settings.get(u)), { llm: 'qwen3:8b', embed: '', vision: '', speech: '' })
  // Not once anything is named: a blank beside a name is a role switched off.
  assert.deepEqual(await modelsForEnv({ llm: 'x', embed: '', vision: '', speech: '' }), {})
})

// The installer's --endpoint, with no model names. The first-run pickers named
// them; without this every role stayed off on an install that had asked for AI.
test('an endpoint set by the environment gets models when first run ends', async t => {
  process.env.KOTHAI_AI_BASE_URL = MINE
  t.after(() => delete process.env.KOTHAI_AI_BASE_URL)
  listed[MINE] = ['qwen3:8b', 'bge-m3']
  await initProvider({}, { load })
  await send(handleSaveSettings, { configured: true }, dir())
  assert.deepEqual(settings.get(u), { llm: 'qwen3:8b', embed: 'bge-m3', vision: '', speech: '' })
})

test('what was saved before there was a model is indexed once one is connected', async () => {
  await initProvider({}, { load })
  save()
  await connect({ key: 'sk-proj-abc' }, dir())
  assert.deepEqual(
    jobs().map(j => j.kind),
    ['index'],
  )
})

// ---- Claude, and a second key --------------------------------------------------

test('Claude says there is no search by meaning, and a second key adds it', async () => {
  const d = dir()
  await initProvider({}, { load })
  const first = await connect({ key: 'sk-ant-abc' }, d)
  assert.deepEqual(first.body, { provider: 'Claude', pictures: true, search: false, missing: [] })
  const second = await connect({ key: 'sk-or-abc', role: 'embed' }, d)
  // Not "OpenRouter reads what you save": Claude still does.
  assert.equal(second.body.provider, 'Claude with OpenRouter')
  assert.equal(second.body.search, true)
  assert.deepEqual(tried().at(-1), {
    url: `${OPENROUTER}/embeddings`,
    key: 'sk-or-abc',
    model: 'openai/text-embedding-3-small',
  })
  const creds = readCredentials(d)
  assert.equal(creds?.providerId, 'claude', 'the shared service is still Claude')
  assert.equal(creds?.apiKey, 'sk-ant-abc')
  assert.equal(creds?.roles?.embed?.providerId, 'openrouter')
  assert.equal(settings.get(u).llm, 'claude-haiku-5-5', "a role's own service names only that role's model")
})

test('a Claude key is not taken for search by meaning', async () => {
  const d = await onOpenAi()
  const r = await connect({ key: 'sk-ant-abc', role: 'embed' }, d)
  assert.equal(r.status, 400)
  assert.deepEqual(sent, [])
  assert.equal(readCredentials(d)?.roles, undefined)
})

// The stored embedding name stayed, embeddings went to Claude's URL, and a
// re-embed was queued that failed on every note. Now the role is off.
test('switching to Claude turns embeddings off rather than sending them to Claude', async () => {
  const d = await onOpenAi()
  await indexed()
  await connect({ key: 'sk-ant-abc' }, d)
  await drain()
  assert.equal(embeds, 0, 'no re-embed against a service with no embeddings')
  assert.equal(getAiConfig().roles.embed.baseUrl, null)
  const { res, sent: got } = mockRes()
  await handleGetSettings(me(), res)
  assert.deepEqual(record(got.json().endpoints).embed, {
    configured: false,
    host: null,
    inherited: true,
    providerId: null,
  })
})

// ---- Ollama and custom addresses -----------------------------------------------

test('Ollama is found where it answers, and what it lacks is named', async () => {
  const d = dir()
  listed = { [OLLAMA]: null, [HOST_OLLAMA]: ['llama3.2:3b'] }
  await initProvider({}, { load })
  const found = mockRes()
  await handleFindOllama(found.res)
  assert.deepEqual(found.sent.json(), { found: true })
  const r = await connect({ providerId: 'ollama-local' }, d)
  assert.deepEqual(r.body, {
    provider: 'Ollama on this machine',
    pictures: false,
    search: false,
    missing: ['nomic-embed-text', 'llama3.2-vision'],
  })
  assert.equal(readCredentials(d)?.baseUrl, HOST_OLLAMA, 'the address that answered')
})

// First run names the `ollama pull` commands and says to connect again. The blank
// kept from the first time then won over the model just pulled.
test('connecting Ollama again turns on what has been pulled since', async () => {
  const d = dir()
  listed[OLLAMA] = ['llama3.2:3b']
  await initProvider({}, { load })
  await connect({ providerId: 'ollama-local' }, d)
  listed[OLLAMA] = ['llama3.2:3b', 'nomic-embed-text:latest', 'llama3.2-vision:latest']
  const again = await connect({ providerId: 'ollama-local' }, d)
  assert.deepEqual([again.body.search, again.body.pictures, again.body.missing], [true, true, []])
})

// Names say little about what a model can do, and nobody can pick another here.
test('when the first model an address lists cannot chat, the next is tried', async () => {
  const d = dir()
  listed[MINE] = ['odd-one', 'qwen3']
  refuse = { status: 400, body: { error: { message: 'odd-one does not support chat' } }, only: 'odd-one' }
  await initProvider({}, { load })
  assert.equal((await connect({ baseUrl: MINE }, d)).status, 200)
  assert.equal(settings.get(u).llm, 'qwen3')
  // A key that is refused is refused for every model.
  sent.length = 0
  refuse = { status: 401, body: {} }
  assert.equal((await connect({ baseUrl: 'http://10.0.0.6/v1', key: 'k' }, d)).status, 400)
  assert.ok(tried().length <= 1)
})

test('an address with no model list says what is probably missing from it', async () => {
  await initProvider({}, { load })
  const real = globalThis.fetch
  globalThis.fetch = (async () => new Response('nope', { status: 404 })) as typeof fetch
  const r = await connect({ baseUrl: 'http://10.0.0.5:8000' }, dir())
  globalThis.fetch = real
  assert.match(String(r.body.error), /\/v1/)
})

// Copied from a page that shortens it on screen. It cannot even be sent.
test('a key with a character no key has is said to be cut short', async () => {
  const d = await onOpenAi()
  const r = await connect({ key: 'sk-proj-abc…' }, d)
  assert.equal(r.body.code, 'invalid_input')
  assert.match(String(r.body.error), /whole/)
  assert.deepEqual(sent, [])
})

test('an Ollama that is not there, or has nothing to read with, says so', async () => {
  const d = dir()
  await initProvider({}, { load })
  listed = { [OLLAMA]: null, [HOST_OLLAMA]: null }
  const gone = mockRes()
  await handleFindOllama(gone.res)
  assert.deepEqual(gone.sent.json(), { found: false })
  assert.equal((await connect({ providerId: 'ollama-local' }, d)).body.code, 'unreachable')
  listed = { [OLLAMA]: ['nomic-embed-text:latest'] }
  const empty = await connect({ providerId: 'ollama-local' }, d)
  assert.equal(empty.body.code, 'model_missing')
  assert.match(String(empty.body.error), /ollama pull llama3\.2:3b/)
  assert.equal(readCredentials(d), null)
})

test('a custom address is used as typed, with the models it lists', async () => {
  const d = dir()
  listed[MINE] = ['mistral-small']
  await initProvider({}, { load })
  const r = await connect({ baseUrl: `${MINE}/`, key: 'k' }, d)
  assert.deepEqual([r.status, r.body.provider], [200, '10.0.0.5'])
  assert.deepEqual(readCredentials(d), { baseUrl: MINE, apiKey: 'k', providerId: null })
  assert.deepEqual(settings.get(u), { llm: 'mistral-small', embed: '', vision: '', speech: '' })
})

test('an address that is not one is refused and the working service survives', async () => {
  const d = await onOpenAi()
  for (const baseUrl of ['not a url', 'file:///etc/passwd']) {
    const r = await connect({ baseUrl }, d)
    assert.deepEqual([r.status, r.body.code], [400, 'invalid_input'], baseUrl)
  }
  assert.deepEqual(sent, [])
  assert.equal(readCredentials(d)?.apiKey, 'sk-proj-old')
})

test('nothing to connect with is refused', async () => {
  const d = await onOpenAi()
  for (const body of [{}, { key: ' ' }, { providerId: 'openai' }, { providerId: 'made-up', key: 'k' }])
    assert.equal((await connect(body, d)).body.code, 'invalid_input', JSON.stringify(body))
  assert.deepEqual(sent, [])
})

// ---- after first run -----------------------------------------------------------

// A new key for the same service used to put the built-in models back over the
// ones the person had chosen in Settings.
test('a new key for the same service keeps the models chosen since', async () => {
  const d = await onOpenAi()
  settings.save(u, { models: { llm: 'gpt-6.2-sol', vision: '' } })
  await indexed()
  assert.equal((await connect({ key: 'sk-proj-new' }, d)).status, 200)
  await drain()
  assert.equal(tried()[0].model, 'gpt-6.2-sol', 'tried with the model in use')
  assert.equal(readCredentials(d)?.apiKey, 'sk-proj-new')
  assert.deepEqual(settings.get(u), { llm: 'gpt-6.2-sol', embed: 'text-embedding-3-small', vision: '', speech: '' })
  assert.equal(embeds, 0, 'a new key is not a new vector space')
})

test('a key that does not work leaves the one that does', async () => {
  const d = await onOpenAi()
  refuse = { status: 401, body: {} }
  assert.equal((await connect({ key: 'sk-or-bad' }, d)).body.code, 'key_refused')
  assert.equal(readCredentials(d)?.apiKey, 'sk-proj-old')
  assert.equal(getAiConfig().roles.llm.baseUrl, OPENAI)
  assert.equal(settings.get(u).llm, 'gpt-6-luna')
})

// Embeddings on their own Ollama were handed OpenRouter's embedding name, and a
// whole-library re-embed was queued against a model that Ollama does not have.
const withOwnEmbed = () =>
  connected(
    {
      baseUrl: OPENAI,
      apiKey: 'k',
      providerId: 'openai',
      roles: { embed: { baseUrl: OLLAMA, apiKey: null, providerId: 'ollama-local' } },
    },
    { llm: 'gpt-6-luna', embed: 'nomic-embed-text', vision: 'gpt-6-luna' },
  )
test('changing the shared service leaves a role with its own service alone', async () => {
  const d = await withOwnEmbed()
  await indexed()
  await connect({ key: 'sk-or-abc' }, d)
  await drain()
  assert.deepEqual(settings.get(u), {
    llm: 'openai/gpt-6-luna',
    embed: 'nomic-embed-text',
    vision: 'openai/gpt-6-luna',
    speech: 'openai/gpt-transcribe',
  })
  assert.equal(embeds, 0, 'embeddings did not move, so nothing is re-embedded')
})

// The vectors in the library belong to one model at one endpoint. Two hosts
// serving "text-embedding-3-small" need not agree.
test('moving embeddings to another service indexes the library again', async () => {
  const d = await onOpenAi()
  await indexed()
  await connect({ key: 'sk-or-abc', role: 'embed' }, d)
  await drain()
  assert.equal(embeds, 1)
  await connect({ key: 'sk-or-new', role: 'embed' }, d)
  await drain()
  assert.equal(embeds, 1, 'the same service again moves nothing')
})

// ---- disconnecting -------------------------------------------------------------

// There is no on-device provider to fall back on: disconnecting leaves AI off.
test('disconnecting removes the credential, and keeps the model names for next time', async () => {
  const d = await onOpenAi()
  assert.equal((await clear({}, d)).status, 200)
  assert.equal(existsSync(path.join(d, 'credentials.json')), false, 'the key is gone from disk')
  assert.equal(getAiConfig().source, 'none')
  assert.equal(settings.get(u).llm, 'gpt-6-luna')
})

test('clearing one role removes only its own service', async () => {
  const d = await onClaude()
  await connect({ key: 'sk-or-abc', role: 'embed' }, d)
  assert.equal((await clear({ role: 'embed' }, d)).status, 200)
  assert.deepEqual(readCredentials(d), { baseUrl: CLAUDE, apiKey: 'sk-ant-1', providerId: 'claude' })
  // The shared service is Claude, so falling back to it is no embeddings at all.
  assert.equal(getAiConfig().roles.embed.baseUrl, null, 'embedding is off, not sent to Claude')
})

// The override's model stayed stored after it was cleared, so OpenRouter's
// embedding name was sent to a shared OpenAI endpoint that does not know it.
test('clearing a role’s service puts it back on the shared one’s default model', async () => {
  const d = await withOwnEmbed()
  await clear({ role: 'embed' }, d)
  assert.equal(settings.get(u).embed, 'text-embedding-3-small')
  assert.equal(settings.get(u).llm, 'gpt-6-luna')
})

// ---- set by the environment ----------------------------------------------------

// The credential file is ignored entirely once any *_BASE_URL is set by env,
// so a save there would answer 200 and change nothing at all.
test('with a service set by environment, both routes refuse rather than write a file nobody reads', async t => {
  const d = await onClaude()
  process.env.KOTHAI_AI_EMBED_BASE_URL = MINE
  t.after(() => delete process.env.KOTHAI_AI_EMBED_BASE_URL)
  for (const r of [await connect({ key: 'sk-proj-abc' }, d), await clear({}, d)])
    assert.deepEqual([r.status, r.body.code], [409, 'env_managed'])
  assert.deepEqual(sent, [])
  assert.equal(readCredentials(d)?.apiKey, 'sk-ant-1', 'the file is untouched')
  const { res, sent: got } = mockRes()
  await handleGetSettings(me(), res)
  assert.equal(got.json().source, 'env')
})

// ---- what Settings is told -----------------------------------------------------

test('GET /settings reports each role, which borrow the shared service, and never a key', async t => {
  await withOwnEmbed()
  process.env.KOTHAI_AI_EMBED_MODEL = 'pinned-embed'
  t.after(() => delete process.env.KOTHAI_AI_EMBED_MODEL)
  const { res, sent: got } = mockRes()
  await handleGetSettings(me(), res)
  const body = got.json()
  const endpoints = record(body.endpoints)
  assert.deepEqual(endpoints.vision, {
    configured: true,
    host: 'api.openai.com',
    inherited: true,
    providerId: 'openai',
  })
  assert.deepEqual(endpoints.embed, {
    configured: true,
    host: 'ollama',
    inherited: false,
    providerId: 'ollama-local',
  })
  assert.equal(record(endpoints.llm).inherited, false)
  assert.deepEqual(body.endpoint, endpoints.llm, 'the old field is the shared entry')
  // The name, so Settings shows the model in use rather than the stored one
  // env overrides. A model id is not a credential.
  assert.deepEqual(body.envModels, { embed: 'pinned-embed' })
  assert.equal(body.source, 'file')
  assert.ok(records(body.catalogue).some(e => e.id === 'gemini'))
  assert.ok(!got.body?.toString().includes('"k"'))
})

// Settings offered "Use api.anthropic.com for embeddings" on a Claude install,
// which turned embeddings off: borrowing a chat-only endpoint is no endpoint.
// The client can only tell that from the catalogue entry the shared one is.
test('GET /settings names the catalogue entry each endpoint is', async () => {
  await onClaude()
  const { res, sent: got } = mockRes()
  await handleGetSettings(me(), res)
  assert.equal(record(record(got.json().endpoints).llm).providerId, 'claude')
  assert.equal(record(record(got.json().endpoints).embed).providerId, null, 'embeddings have no endpoint at all')
  assert.equal(roleEnabled('embed'), false)
})

// ---- speech --------------------------------------------------------------------

test('Claude cannot turn audio into text, so another service is asked for', async () => {
  const d = await onClaude()
  assert.equal(getAiConfig().roles.speech.baseUrl, null)
  const no = await connect({ key: 'sk-ant-2', role: 'speech' }, d)
  assert.deepEqual([no.status, no.body.code], [400, 'invalid_input'])
  assert.match(String(no.body.error), /Claude cannot turn audio into text/)
  assert.deepEqual(sent, [])
  assert.equal((await connect({ key: 'sk-proj-abc', role: 'speech' }, d)).status, 200)
  assert.deepEqual(tried(), [{ url: `${OPENAI}/audio/transcriptions`, key: 'sk-proj-abc', model: 'gpt-transcribe' }])
  assert.equal(settings.get(u).speech, 'gpt-transcribe')
  assert.equal(settings.get(u).llm, 'claude-haiku-5-5', 'the rest stays where it was')
})

test('Groq is typed as an address, for speech alone', async () => {
  const d = await onClaude()
  const groq = 'https://api.groq.com/openai/v1'
  listed[groq] = ['llama-4', 'whisper-large-v3-turbo']
  assert.equal((await connect({ baseUrl: groq, key: 'gsk', role: 'speech' }, d)).status, 200)
  assert.equal(settings.get(u).speech, 'whisper-large-v3-turbo')
  assert.deepEqual(readCredentials(d)?.roles?.speech, { baseUrl: groq, apiKey: 'gsk', providerId: null })
})
