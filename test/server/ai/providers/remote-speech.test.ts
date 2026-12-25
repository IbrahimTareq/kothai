// Turning audio into text (providers/remote-speech.ts): what is sent, what is
// read back, what a call costs, and which role its failures belong to.
import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { listenOnLoopback } from '../../../helpers/http.ts'
import { _useMemoryDb, db } from '../../../../apps/server/core/db/open.ts'
import { startUsageLog, withStep } from '../../../../apps/server/ai/usage.ts'
import { FeatureDisabledError } from '../../../../apps/server/ai/roles.ts'
import { createRemoteProvider } from '../../../../apps/server/ai/providers/remote.ts'
import { RemoteError } from '../../../../apps/server/ai/providers/remote-http.ts'

let answers: Record<string, [number, unknown]> = {}
const seen: { method: string; url: string; headers: IncomingHttpHeaders; body: Buffer }[] = []
const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    const url = String(req.url)
    seen.push({ method: String(req.method), url, headers: req.headers, body: Buffer.concat(chunks) })
    const [status, body] = answers[url] ?? [404, {}]
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })
})
const base = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => server.close())

const PATH = '/audio/transcriptions'
const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'kothai-speech-')), 'piece-3.mp3')
writeFileSync(file, 'the sound of it')

const PRICE = { model: 'gpt-transcribe', perMinute: 0.0045 }
const make = (speech = 'gpt-transcribe', speechPrice: typeof PRICE | null = PRICE) => {
  const ep = { baseUrl: base, apiKey: 'k' }
  return createRemoteProvider({
    endpoints: { llm: ep, embed: ep, vision: ep, speech: { ...ep, speechPrice: speechPrice ?? undefined } },
    models: { llm: 'm', embed: 'e', vision: 'v', speech },
  })
}
const rows = () =>
  db()
    .prepare('SELECT step, model, ok, status, cost_usd FROM ai_usage ORDER BY id')
    .all()
    .map(r => ({ ...r }))

beforeEach(() => {
  _useMemoryDb()
  startUsageLog()
  seen.length = 0
  answers = { [PATH]: [200, { text: ' Hello ' }] }
})

test('the audio is sent as a form, with the model and a plain answer asked for', async () => {
  assert.equal(await make().transcribe({ file, seconds: 40 }), 'Hello')
  const [{ method, url, headers, body }] = seen
  assert.deepEqual([method, url, headers.authorization], ['POST', PATH, 'Bearer k'])
  assert.match(String(headers['content-type']), /^multipart\/form-data; boundary=/)
  const form = await new Response(new Uint8Array(body), {
    headers: { 'content-type': String(headers['content-type']) },
  }).formData()
  assert.deepEqual([...form.keys()].sort(), ['file', 'model', 'response_format'])
  assert.deepEqual([form.get('model'), form.get('response_format')], ['gpt-transcribe', 'json'])
  const sent = form.get('file')
  assert.ok(sent instanceof File)
  assert.deepEqual([sent.name, await sent.text()], ['piece-3.mp3', 'the sound of it'])
})

test('a silence is an empty text; an answer with no text at all is a bad one', async () => {
  answers[PATH] = [200, { text: '' }]
  assert.equal(await make().transcribe({ file, seconds: 40 }), '')
  answers[PATH] = [200, { segments: [] }]
  await assert.rejects(
    make().transcribe({ file, seconds: 40 }),
    e => e instanceof RemoteError && e.code === 'bad_response' && e.transient,
  )
})

test('a call is one row, priced as the service says, else by the minute, else not at all', async () => {
  const said = (p: ReturnType<typeof make>) => withStep('transcribe', () => p.transcribe({ file, seconds: 40 }))
  await said(make())
  answers[PATH] = [200, { text: 'x', usage: { seconds: 40, cost: 0.002 } }]
  await said(make())
  answers[PATH] = [200, { text: 'x' }]
  await said(make('whisper-large-v3'))
  await said(make('gpt-transcribe', null))
  const row = { step: 'transcribe', model: 'gpt-transcribe', ok: 1, status: 200 }
  assert.deepEqual(rows(), [
    { ...row, cost_usd: (40 / 60) * 0.0045 },
    { ...row, cost_usd: 0.002 },
    { ...row, model: 'whisper-large-v3', cost_usd: null },
    { ...row, cost_usd: null },
  ])
})

test('a refused call is a row with no cost', async () => {
  answers[PATH] = [400, { error: { message: 'no' } }]
  await assert.rejects(make().transcribe({ file, seconds: 40 }))
  assert.deepEqual(rows(), [{ step: 'other', model: 'gpt-transcribe', ok: 0, status: 400, cost_usd: null }])
})

test('the price is the known model’s and nobody else’s', () => {
  assert.equal(make().speechPrice(), 0.0045)
  assert.equal(make('whisper-large-v3').speechPrice(), null)
  assert.equal(make('gpt-transcribe', null).speechPrice(), null)
})

test('a vision model that is refused leaves speech working, and the reverse', async () => {
  const picture = path.join(path.dirname(file), 'p.png')
  writeFileSync(picture, 'x')
  answers['/chat/completions'] = [400, {}]
  const a = make()
  await assert.rejects(a.describeImage({ absPath: picture }))
  await assert.rejects(a.describeImage({ absPath: picture }), FeatureDisabledError)
  assert.equal(await a.transcribe({ file, seconds: 40 }), 'Hello')

  answers['/chat/completions'] = [200, { choices: [{ message: { content: 'a door' } }] }]
  answers[PATH] = [404, {}]
  const b = make()
  await assert.rejects(b.transcribe({ file, seconds: 40 }), RemoteError)
  await assert.rejects(b.transcribe({ file, seconds: 40 }), FeatureDisabledError)
  assert.equal(await b.describeImage({ absPath: picture }), 'a door')
})

test('with no model named the role is off', async () => {
  const p = make('')
  assert.equal(p.roleEnabled('speech'), false)
  await assert.rejects(
    p.transcribe({ file, seconds: 1 }),
    e => e instanceof FeatureDisabledError && e.code === 'speech_off',
  )
})

test('Settings is offered only the models that turn speech into text', async () => {
  answers['/models'] = [200, { data: [{ id: 'gpt-6-luna' }, { id: 'gpt-transcribe' }] }]
  const p = make()
  assert.deepEqual((await p.listModels()).speech, [{ key: 'gpt-transcribe', label: 'gpt-transcribe' }])
  // OpenRouter lists its speech models apart from the rest, so a list with none
  // says nothing about a name.
  answers['/models'] = [200, { data: [{ id: 'gpt-6-luna' }] }]
  const q = make()
  await q.listModels()
  assert.deepEqual(q.validateModel('speech', 'openai/gpt-transcribe'), { ok: true })
})
