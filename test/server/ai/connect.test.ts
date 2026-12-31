// Pasting a key: whose it is, whether it works, and which models to use with it.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { serviceOfKey } from '@kothai/api/keys'
import { findOllama, pickModels, tryKey } from '../../../apps/server/ai/connect.ts'
import { ENDPOINTS, findEndpoint } from '../../../apps/server/ai/endpoints.ts'
import type { Endpoint } from '../../../apps/server/ai/endpoints.ts'
import { listenOnLoopback } from '../../helpers/http.ts'

const entry = (id: string): Endpoint => {
  const e = findEndpoint(id)
  assert.ok(e)
  return e
}

test('a key is recognised by how it starts', () => {
  const whose = (key: string) => serviceOfKey(key, ENDPOINTS)?.id ?? null
  assert.equal(whose('sk-or-v1-abc'), 'openrouter')
  assert.equal(whose('sk-proj-abc'), 'openai')
  assert.equal(whose('sk-svcacct-abc'), 'openai')
  assert.equal(whose('AIzaSyabc'), 'gemini')
  assert.equal(whose('AQ.Ab8abc'), 'gemini')
  assert.equal(whose('sk-ant-api03-abc'), 'claude')
  // Copied with a line break or a space around it.
  assert.equal(whose('  sk-or-v1-abc\n'), 'openrouter')
})

// A plain sk- is OpenAI's old form and DeepSeek's too: guessing would hand one
// company the other's key.
test('a key that could be from more than one service is nobody’s', () => {
  for (const key of ['sk-abc', 'gsk_abc', 'xai-abc', '', 'sk-orange'])
    assert.equal(serviceOfKey(key, ENDPOINTS), null, key)
})

test('a hosted service gets its built-in models, whatever it lists', () => {
  assert.deepEqual(pickModels(entry('openai'), ['gpt-9', 'dall-e-3']), entry('openai').defaults)
})

// Handed out as they are, the names a person kept on a reconnect were written
// over the built-in ones, and every later connect was given them until a restart.
test('a service’s built-in models are not the caller’s to change', () => {
  pickModels(entry('openai'), []).speech = ''
  assert.equal(entry('openai').defaults.speech, 'gpt-transcribe')
})

test('an Ollama gets the usual models if it has them, else ones it has, else none', () => {
  const ollama = entry('ollama-local')
  assert.deepEqual(pickModels(ollama, ['qwen3:8b', 'llama3.2:3b', 'nomic-embed-text:latest']), {
    llm: 'llama3.2:3b',
    embed: 'nomic-embed-text:latest',
    vision: '',
    speech: '',
  })
  assert.deepEqual(pickModels(ollama, ['mxbai-embed-large', 'qwen3:8b', 'llava:7b']), {
    llm: 'qwen3:8b',
    embed: 'mxbai-embed-large',
    vision: 'llava:7b',
    speech: '',
  })
  // An embedding model with nothing in its name to say so.
  assert.equal(pickModels(ollama, ['all-minilm:latest', 'qwen3:8b']).llm, 'qwen3:8b')
  assert.equal(pickModels(ollama, ['qwen3:8b', 'qwen2.5vl:7b']).vision, 'qwen2.5vl:7b')
  assert.equal(pickModels(ollama, ['gemma3:4b']).vision, 'gemma3:4b')
  assert.deepEqual(pickModels(ollama, []), { llm: '', embed: '', vision: '', speech: '' })
  assert.deepEqual(pickModels(null, ['some-model']), { llm: 'some-model', embed: '', vision: '', speech: '' })
})

let answer: [number, unknown] = [200, {}]
const seen: { url: string; auth: string; body: Record<string, unknown> }[] = []
const server = createServer((req, res) => {
  let b = ''
  req.on('data', c => (b += c))
  req.on('end', () => {
    seen.push({
      url: String(req.url),
      auth: String(req.headers.authorization),
      body: b.startsWith('{') ? JSON.parse(b) : { form: b },
    })
    res.writeHead(answer[0], { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer[1]))
  })
})
const base = `http://127.0.0.1:${await listenOnLoopback(server)}/v1`
after(() => {
  server.closeAllConnections()
  server.close()
})
const attempt = async (status: number, body: unknown, role: 'llm' | 'embed' | 'speech' = 'llm') => {
  answer = [status, body]
  seen.length = 0
  return tryKey({ entry: entry('openai'), baseUrl: base, apiKey: 'k', model: 'm', role })
}
const chat = { choices: [{ message: { content: 'ok' } }] }

test('a key is tried once, with the model it will be used with', async () => {
  assert.equal(await attempt(200, chat), null)
  assert.deepEqual(
    seen.map(s => [s.url, s.auth, s.body.model]),
    [['/v1/chat/completions', 'Bearer k', 'm']],
  )
  assert.equal(await attempt(200, { data: [{ embedding: [1] }] }, 'embed'), null)
  assert.deepEqual(
    seen.map(s => s.url),
    ['/v1/embeddings'],
  )
})

test('what went wrong is said in words, with no variable to go and set', async () => {
  const error = (message: string, code?: string) => ({ error: { message, code } })
  const code = async (status: number, body: unknown) => {
    const r = await attempt(status, body)
    assert.equal(seen.length, 1, 'someone is watching: no retries')
    assert.doesNotMatch(r?.error ?? '', /KOTHAI_/)
    return r?.code
  }
  assert.equal(await code(401, error('bad key')), 'key_refused')
  // An account with no credit: OpenAI, OpenRouter and Claude each say it their own way.
  assert.equal(await code(429, error('You exceeded your current quota', 'insufficient_quota')), 'no_credit')
  assert.equal(await code(402, error('Insufficient credits')), 'no_credit')
  assert.equal(await code(400, error('Your credit balance is too low to access the Anthropic API.')), 'no_credit')
  assert.equal(await code(429, error('Slow down')), 'unreachable')
  assert.equal(await code(404, error('no such model')), 'model_missing')
  assert.equal(await code(503, error('down')), 'unreachable')
})

// These all read "did not answer. Check that it is running", of a service that had
// answered and said why.
test('when a service says why, its words are passed on', async () => {
  const said = async (status: number, message: string) => attempt(status, { error: { message } })
  const memory = await said(500, 'model requires more system memory (5.6 GiB) than is available')
  assert.match(memory?.error ?? '', /OpenAI said: model requires more system memory/)
  assert.match((await said(400, 'm does not support chat'))?.error ?? '', /does not support chat/)
  // Google answers a bad key with 400.
  assert.equal((await said(400, 'API key not valid. Please pass a valid API key.'))?.code, 'key_refused')
  // A service that repeats the key back must not put it on the screen.
  answer = [400, { error: { message: 'no good: secret-key' } }]
  const r = await tryKey({ entry: null, baseUrl: base, apiKey: 'secret-key', model: 'm', role: 'llm' })
  assert.ok(r && !r.error.includes('secret-key'))
})

test('an address that answers something else is not connected', async () => {
  assert.equal((await attempt(200, { hello: 'world' }))?.code, 'unreachable')
})

// Google: a key just made can be refused for up to a minute.
test('a refused Gemini key says a new one may need a minute', async () => {
  answer = [401, {}]
  const r = await tryKey({ entry: entry('gemini'), baseUrl: base, apiKey: 'k', model: 'm', role: 'llm' })
  assert.match(r?.error ?? '', /minute/)
})

// The compose profile's Ollama is at one address and one on the host at the
// other. With the first alone, a host Ollama was never found.
test('Ollama is looked for at both its addresses, and the one that answers is reported', async () => {
  answer = [200, { data: [{ id: 'llama3.2:3b' }] }]
  const ollama = { ...entry('ollama-local'), baseUrl: 'http://127.0.0.1:1/v1', fallbackUrl: base }
  assert.deepEqual(await findOllama(ollama), { baseUrl: base, models: ['llama3.2:3b'] })
  assert.equal(await findOllama({ ...ollama, fallbackUrl: 'http://127.0.0.1:2/v1' }), null)
})

test('a speech model is tried with a second of silence, and hearing nothing is success', async () => {
  assert.equal(await attempt(200, { text: '' }, 'speech'), null)
  assert.deepEqual(
    seen.map(s => s.url),
    ['/v1/audio/transcriptions'],
  )
  assert.match(String(seen[0].body.form), /filename="silence\.wav"[\s\S]*RIFF[\s\S]*WAVEfmt /)
  assert.equal((await attempt(200, { data: [] }, 'speech'))?.code, 'unreachable')
  assert.equal((await attempt(404, { error: { message: 'no such model' } }, 'speech'))?.code, 'model_missing')
})
