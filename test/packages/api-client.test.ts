import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiRequestError, createClient } from '@kothai/api'

interface Call {
  url: string
  init?: RequestInit
}

function fake(status: number, body: unknown) {
  const calls: Call[] = []
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

test('a query leaves out what is not set, and an id cannot change the path', async () => {
  const { calls, fetch } = fake(200, {})
  const api = createClient({ baseUrl: 'http://h:1/', fetch })
  await api.items({ cursor: 'c', limit: 5, space: 's 1', q: undefined })
  await api.item('../wipe?x')
  await api.saveItem({ url: 'https://x.test', note: 'hi' })
  assert.deepEqual(
    calls.map(c => `${c.init?.method} ${c.url}`),
    [
      'GET http://h:1/api/v1/items?cursor=c&limit=5&space=s+1',
      'GET http://h:1/api/v1/items/..%2Fwipe%3Fx',
      'POST http://h:1/api/v1/items',
    ],
  )
  assert.equal(calls[2].init?.body, JSON.stringify({ url: 'https://x.test', note: 'hi' }))
})

// The file goes as the body, its name as a header a non-ASCII name survives,
// and a retry carries the same id as the first try.
test('a file is sent as itself, its name and the retry id beside it', async () => {
  const { calls, fetch } = fake(200, { id: 'a', alreadySaved: false })
  const api = createClient({ baseUrl: 'http://h', fetch })
  const file = new Blob(['%PDF-'])
  await api.saveFile(file, 'রবি.pdf', 'share-1')
  await api.saveItem({ text: 'a thought' }, 'share-2')
  const [sent, note] = calls.map(c => new Headers(c.init?.headers))
  assert.equal(calls[0].init?.body, file)
  assert.deepEqual(
    [sent.get('content-type'), decodeURIComponent(sent.get('x-kothai-filename') ?? ''), sent.get('x-kothai-client-id')],
    ['application/octet-stream', 'রবি.pdf', 'share-1'],
  )
  assert.deepEqual([note.get('content-type'), note.get('x-kothai-client-id')], ['application/json', 'share-2'])
})

// Every frame cut at every byte: a network splits a stream where it likes,
// the middle of a Bengali letter included.
test('an answer is read however its stream is cut', async () => {
  const frames = [
    'event: sources\ndata: {"sources":[{"id":"a"}]}\n\n',
    'event: delta\ndata: {"text":"কলা "}\n\n',
    'event: delta\ndata: {"text":"and\\n\\nmore"}\n\n',
    'event: done\ndata: {"chatId":"c1"}\n\n',
  ]
  const bytes = new TextEncoder().encode(frames.join(''))
  for (const size of [1, 2, 3, 7, bytes.length]) {
    const fetch = (async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size))
            c.close()
          },
        }),
        { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
      )) as typeof globalThis.fetch
    const heard = { text: '', sources: [] as string[] }
    const { chatId } = await createClient({ baseUrl: 'http://h', fetch }).ask(
      { question: 'q' },
      {
        onSources: items => heard.sources.push(...items.map(i => i.id)),
        onDelta: t => {
          heard.text += t
        },
      },
    )
    assert.deepEqual([chatId, heard.text, heard.sources], ['c1', 'কলা and\n\nmore', ['a']], `cut every ${size}`)
  }
})

test('an answer that fails halfway throws with its code; one sent whole is heard the same way', async () => {
  const stream = (async () =>
    new Response(
      'event: delta\ndata: {"text":"So"}\n\nevent: error\ndata: {"error":"boom","code":"model_failed"}\n\n',
      {
        headers: { 'content-type': 'text/event-stream' },
      },
    )) as typeof globalThis.fetch
  const err = await createClient({ baseUrl: 'http://h', fetch: stream })
    .ask({ question: 'q' }, {})
    .catch(e => e)
  assert.deepEqual([err.code, err.message], ['model_failed', 'boom'])
  const whole = fake(200, { answer: 'Nothing saved yet.', sources: [], chatId: 'c2' })
  let text = ''
  const { chatId } = await createClient({ baseUrl: 'http://h', fetch: whole.fetch }).ask(
    { question: 'q' },
    {
      onDelta: t => {
        text += t
      },
    },
  )
  assert.deepEqual([text, chatId], ['Nothing saved yet.', 'c2'])
})

test('the bearer header is sent only when a token is given', async () => {
  const a = fake(200, {})
  await createClient({ baseUrl: 'http://h', fetch: a.fetch }).spaces()
  assert.equal(new Headers(a.calls[0].init?.headers).has('authorization'), false)
  const b = fake(200, {})
  await createClient({ baseUrl: 'http://h', token: 't0k', fetch: b.fetch }).spaces()
  assert.equal(new Headers(b.calls[0].init?.headers).get('authorization'), 'Bearer t0k')
})

test('a non-2xx answer throws ApiRequestError with status and code', async () => {
  const { fetch } = fake(401, { error: 'sign in', code: 'auth_required' })
  const err = await createClient({ baseUrl: 'http://h', fetch })
    .spaces()
    .catch(e => e)
  assert.ok(err instanceof ApiRequestError)
  assert.equal(err.status, 401)
  assert.equal(err.code, 'auth_required')
  assert.equal(err.message, 'sign in')
})

test('a body that is not JSON throws with code network', async () => {
  const { fetch } = fake(502, '<html>bad gateway</html>')
  const err = await createClient({ baseUrl: 'http://h', fetch })
    .info()
    .catch(e => e)
  assert.ok(err instanceof ApiRequestError)
  assert.equal(err.status, 502)
  assert.equal(err.code, 'network')
})

test('a fetch that rejects throws with code network', async () => {
  const fetch = (async () => {
    throw new TypeError('offline')
  }) as typeof globalThis.fetch
  const err = await createClient({ baseUrl: 'http://h', fetch })
    .info()
    .catch(e => e)
  assert.ok(err instanceof ApiRequestError)
  assert.equal(err.code, 'network')
})

test('an error body without a code keeps the status and reports code network', async () => {
  const { fetch } = fake(500, { error: 'invalid JSON body' })
  const err = await createClient({ baseUrl: 'http://h', fetch })
    .saveItem({ url: 'x' })
    .catch(e => e)
  assert.ok(err instanceof ApiRequestError)
  assert.equal(err.status, 500)
  assert.equal(err.code, 'network')
  assert.equal(err.message, 'invalid JSON body')
})

test('a declutter request can be given up', async () => {
  const signals: (AbortSignal | null | undefined)[] = []
  const api = createClient({
    baseUrl: 'http://k.test',
    fetch: async (_url, init) => {
      signals.push(init?.signal)
      return Response.json({ pile: null, kept: [], letGo: [], ok: true })
    },
  })
  const { signal } = new AbortController()
  const none = { keep: [], letGo: [] }
  await api.nextPile('Food', signal)
  await api.declutter(none, signal)
  await api.undoDeclutter(none, signal)
  assert.deepEqual(
    signals.map(s => s === signal),
    [true, true, true],
  )
})
