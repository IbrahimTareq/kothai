import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { connect } from '../../apps/mobile/src/lib/connect.ts'

const info = { apiVersion: 1, minClientVersion: 1, signIn: ['password'] }
const input = { server: 'https://kothai.test', email: 'me@x.test', password: 'pw' }

// Answers /info as a Kothai server and /sessions with `sessions`; records every call.
function server(sessions: () => Response, answerInfo: () => Response = () => Response.json(info)) {
  const calls: { url: string; body?: string }[] = []
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined })
    return url.endsWith('/api/v1/info') ? answerInfo() : sessions()
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

const refusal = (status: number, code: string, error: string, headers?: HeadersInit) =>
  Response.json({ error, code }, { status, headers })

test('happy path returns token and a dated key name', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 9, 30) })
  try {
    const { calls, fetch } = server(() => Response.json({ key: { id: 'k', scope: 'full' }, token: 'tok' }))
    const result = await connect(input, fetch, 'iPhone')
    assert.deepEqual(result, {
      ok: true,
      server: 'https://kothai.test',
      token: 'tok',
      keyName: 'iPhone · 23 Dec 2026',
      keyId: 'k',
    })
    assert.equal(calls[1].url, 'https://kothai.test/api/v1/sessions')
    assert.deepEqual(JSON.parse(calls[1].body ?? ''), {
      email: 'me@x.test',
      password: 'pw',
      keyName: 'iPhone · 23 Dec 2026',
      scope: 'full',
    })
  } finally {
    mock.timers.reset()
  }
})

test('not kothai', async () => {
  const { calls, fetch } = server(
    () => Response.json({}),
    () => new Response('<!doctype html><title>Router</title>', { headers: { 'content-type': 'text/html' } }),
  )
  assert.deepEqual(await connect(input, fetch, 'iPhone'), { ok: false, message: "That address isn't a Kothai server" })
  assert.equal(calls.length, 1, 'no password is sent to something that is not Kothai')
})

// Most websites, or the wrong port of one, answer /api/v1/info with a 404 page:
// the server was reached, it just is not Kothai.
test('a 404 html page is not kothai', async () => {
  const { fetch } = server(
    () => Response.json({}),
    () => new Response('<!doctype html><h1>Not Found</h1>', { status: 404, headers: { 'content-type': 'text/html' } }),
  )
  assert.deepEqual(await connect(input, fetch, 'iPhone'), { ok: false, message: "That address isn't a Kothai server" })
})

test('ats error reads as needs https', async () => {
  const fetch = (async () => {
    throw new Error(
      'fetch failed: The resource could not be loaded because the App Transport Security policy requires the use of a secure connection. (NSURLErrorDomain -1022)',
    )
  }) as typeof globalThis.fetch
  const result = await connect({ ...input, server: 'http://kothai.example.com' }, fetch, 'iPhone')
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.message : '', /^iOS needs an https address for this server\..*tailscale serve/)
})

test('401 bad_credentials', async () => {
  const { fetch } = server(() => refusal(401, 'bad_credentials', 'Wrong email or password.'))
  assert.deepEqual(await connect(input, fetch, 'iPhone'), { ok: false, message: 'Wrong email or password' })
})

test('429 with Retry-After: 600', async () => {
  const { fetch } = server(() =>
    refusal(429, 'rate_limited', 'Too many attempts. Try again shortly.', { 'retry-after': '600' }),
  )
  assert.deepEqual(await connect(input, fetch, 'iPhone'), {
    ok: false,
    message: 'Too many attempts. Try again in 10 minutes',
  })
})

test('no scheme typed → https:// is tried', async () => {
  const { calls, fetch } = server(() => Response.json({ key: { id: 'k', scope: 'full' }, token: 'tok' }))
  const result = await connect({ ...input, server: ' kothai.tail1234.ts.net ' }, fetch, 'Android phone')
  assert.equal(calls[0].url, 'https://kothai.tail1234.ts.net/api/v1/info')
  assert.equal(result.ok && result.server, 'https://kothai.tail1234.ts.net')
})

test('a server too old for a full key is named, and the key it made removed', async () => {
  const { calls, fetch } = server(() => Response.json({ key: { id: 'k', scope: 'save' }, token: 'tok' }))
  assert.deepEqual(await connect(input, fetch, 'iPhone'), { ok: false, message: 'Update Kothai on your server' })
  assert.equal(calls[2].url, 'https://kothai.test/api/v1/keys/k')
})

test('a bare name that is unreachable is never retried over http', async () => {
  const urls: string[] = []
  const fetch = (async (url: string) => {
    urls.push(url)
    throw new Error('refused')
  }) as typeof globalThis.fetch
  const result = await connect({ ...input, server: 'box:5173' }, fetch, 'Android phone')
  assert.match(!result.ok ? result.message : '', /type http:\/\/ in front/)
  assert.ok(urls.every(u => u.startsWith('https://')))
})
