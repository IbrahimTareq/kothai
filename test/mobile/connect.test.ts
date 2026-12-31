import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { abandon, connect, connectWithCode, takeUp } from '../../apps/mobile/src/lib/connect.ts'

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

const scanned = { server: 'https://kothai.test', code: 'c'.repeat(43) }
const fullKey = () => Response.json({ key: { id: 'k', scope: 'full' }, token: 'tok' })
const AWAY = "Can't reach your Kothai instance at kothai.test. Is this phone on the same Wi-Fi or Tailscale?"

test('a code is swapped for the same connection a password gives', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 9, 30) })
  try {
    const { calls, fetch } = server(fullKey)
    assert.deepEqual(await connectWithCode(scanned, fetch, 'iPhone'), {
      ok: true,
      server: 'https://kothai.test',
      token: 'tok',
      keyName: 'iPhone · 23 Dec 2026',
      keyId: 'k',
    })
    assert.deepEqual(
      calls.map(c => c.url),
      ['https://kothai.test/api/v1/info', 'https://kothai.test/api/v1/phone-codes/use'],
    )
    assert.equal(calls[0].body, undefined)
    assert.deepEqual(JSON.parse(calls[1].body ?? ''), { code: scanned.code, keyName: 'iPhone · 23 Dec 2026' })
  } finally {
    mock.timers.reset()
  }
})

test('no code is sent to something that is not Kothai', async () => {
  const { calls, fetch } = server(
    fullKey,
    () => new Response('<!doctype html><title>Router</title>', { headers: { 'content-type': 'text/html' } }),
  )
  assert.deepEqual(await connectWithCode(scanned, fetch, 'iPhone'), {
    ok: false,
    message: "That address isn't a Kothai server",
  })
  assert.equal(calls.length, 1)
})

test('a server that never answers is unreachable after 15 seconds, and is sent no code', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const calls: string[] = []
    const fetch = ((url: string) => {
      calls.push(url)
      return new Promise(() => {})
    }) as typeof globalThis.fetch
    let said: Awaited<ReturnType<typeof connectWithCode>> | undefined
    connectWithCode(scanned, fetch, 'iPhone').then(got => {
      said = got
    })
    const turn = () => new Promise(r => setImmediate(r))
    mock.timers.tick(14_999)
    await turn()
    assert.equal(said, undefined)
    mock.timers.tick(1)
    await turn()
    assert.deepEqual(said, { ok: false, message: AWAY })
    assert.deepEqual(calls, ['https://kothai.test/api/v1/info'])
  } finally {
    mock.timers.reset()
  }
})

test('a swap is given all the time it takes: the code may be used already', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const answer = later<Response>()
    const fetch = (async (url: string) =>
      url.endsWith('/info') ? Response.json(info) : answer.promise) as typeof globalThis.fetch
    const got = connectWithCode(scanned, fetch, 'iPhone')
    await new Promise(r => setImmediate(r))
    mock.timers.tick(60_000)
    answer.done(fullKey())
    assert.equal((await got).ok, true)
  } finally {
    mock.timers.reset()
  }
})

test('an expired code says where to make another', async () => {
  const { fetch } = server(() => refusal(410, 'code_expired', 'This code has been used or has expired.'))
  assert.deepEqual(await connectWithCode(scanned, fetch, 'iPhone'), {
    ok: false,
    message: 'This code has expired. Make a new one in Settings → Phone & keys',
  })
})

test('a server that cannot be reached is named, whether at the check or at the swap', async () => {
  const off = () => {
    throw new Error('refused')
  }
  for (const { fetch } of [server(fullKey, off), server(off)])
    assert.deepEqual(await connectWithCode(scanned, fetch, 'iPhone'), { ok: false, message: AWAY })
})

test('plain http that iPhone blocks reads as needs https', async () => {
  const { fetch } = server(fullKey, () => {
    throw new Error('App Transport Security policy requires a secure connection (NSURLErrorDomain -1022)')
  })
  const result = await connectWithCode({ ...scanned, server: 'http://kothai.example.com' }, fetch, 'iPhone')
  assert.match(!result.ok ? result.message : '', /^iOS needs an https address for this server\./)
})

test('any other refusal of a code is passed on', async () => {
  const { fetch } = server(() => refusal(500, 'internal', 'Something broke.'))
  assert.deepEqual(await connectWithCode(scanned, fetch, 'iPhone'), { ok: false, message: 'Something broke.' })
})

const A = { server: 'https://a.test', token: 'tok-a', keyName: 'a', keyId: 'ka' }
const B = { server: 'https://b.test', token: 'tok-b', keyName: 'b', keyId: 'kb' }
const OLD = { server: 'https://old.test', token: 'tok-old', keyName: 'old', keyId: 'kold' }
const answers = (to: typeof A) => async () => ({ ok: true as const, ...to })
const later = <T>() => {
  let done = (_: T) => {}
  const promise = new Promise<T>(r => {
    done = r
  })
  return { promise, done }
}

// A phone connected to `at`: what an attempt does to it and to its keys, in order.
function phone(at: typeof A | null = OLD, keys: () => Promise<Response> = async () => Response.json({ ok: true })) {
  const done: string[] = []
  const fetch = ((url: string, init: RequestInit) => {
    done.push(`${init.method} ${url} as ${new Headers(init.headers).get('authorization')}`)
    return keys()
  }) as typeof globalThis.fetch
  const steps = {
    signIn: async (to: typeof A) => {
      const old = at
      at = to
      done.push(`sign in to ${to.server} with ${to.token}`)
      return old
    },
    forget: async () => {
      // A turn later, as clearing pictures from disk is: not waiting for it shows.
      await new Promise(r => setImmediate(r))
      done.push('forget')
    },
  }
  return { done, fetch, steps, at: () => at }
}
const REMOVED = {
  old: 'DELETE https://old.test/api/v1/keys/kold as Bearer tok-old',
  a: 'DELETE https://a.test/api/v1/keys/ka as Bearer tok-a',
}

test('a switch signs in, forgets the old library, and then removes the old key', async () => {
  const { done, fetch, steps } = phone()
  assert.equal(await takeUp(answers(A), fetch, steps), '')
  assert.deepEqual(done, ['sign in to https://a.test with tok-a', 'forget', REMOVED.old])
})

// Signed out by a 401, the phone still holds the old library's pictures.
test('with no connection to replace it still forgets, and there is no key to remove', async () => {
  const { done, fetch, steps } = phone(null)
  assert.equal(await takeUp(answers(A), fetch, steps), '')
  assert.deepEqual(done, ['sign in to https://a.test with tok-a', 'forget'])
})

test('an attempt that fails says why and leaves the old connection alone', async () => {
  const { done, fetch, steps } = phone()
  assert.equal(await takeUp(async () => ({ ok: false, message: 'Expired' }), fetch, steps), 'Expired')
  assert.deepEqual(done, [])
})

test('a switch does not depend on the old server answering', async () => {
  const refuses = phone(OLD, () => Promise.reject(new Error('refused')))
  assert.equal(await takeUp(answers(A), refuses.fetch, refuses.steps), '')
  const silent = phone(OLD, () => new Promise(() => {}))
  const taken = takeUp(answers(A), silent.fetch, silent.steps)
  assert.equal(await Promise.race([taken, new Promise(r => setTimeout(() => r('still waiting'), 200))]), '')
})

test('an attempt left before its server answers changes nothing, and its new key is removed', async () => {
  const { done, fetch, steps } = phone()
  const answer = later<Awaited<ReturnType<ReturnType<typeof answers>>>>()
  const taken = takeUp(() => answer.promise, fetch, steps)
  abandon()
  answer.done(await answers(A)())
  assert.equal(await taken, null)
  assert.deepEqual(done, [REMOVED.a])
})

test('an attempt left before it fails has nothing to say', async () => {
  const { fetch, steps } = phone()
  for (const end of [async () => ({ ok: false as const, message: 'Expired' }), () => Promise.reject(new Error('x'))]) {
    const taken = takeUp(end, fetch, steps)
    abandon()
    assert.equal(await taken, null)
  }
})

test('of two attempts the last one confirmed wins, even when the first answers last', async () => {
  const { done, fetch, steps, at } = phone()
  const answer = later<Awaited<ReturnType<ReturnType<typeof answers>>>>()
  const first = takeUp(() => answer.promise, fetch, steps)
  assert.equal(await takeUp(answers(B), fetch, steps), '')
  answer.done(await answers(A)())
  assert.equal(await first, null)
  assert.equal(at()?.server, B.server)
  assert.deepEqual(done, ['sign in to https://b.test with tok-b', 'forget', REMOVED.old, REMOVED.a])
})

test('an attempt left once it has begun to sign in runs to its end', async () => {
  const { done, fetch, steps } = phone()
  const signIn = (to: typeof A) => {
    abandon()
    return steps.signIn(to)
  }
  assert.equal(await takeUp(answers(A), fetch, { ...steps, signIn }), '')
  assert.deepEqual(done, ['sign in to https://a.test with tok-a', 'forget', REMOVED.old])
})

test('a key that could not be stored says why, and a library that could not be forgotten still loses its key', async () => {
  const { fetch, steps } = phone()
  const full = { ...steps, signIn: () => Promise.reject(new Error('The keychain is locked')) }
  assert.equal(await takeUp(answers(A), fetch, full), 'The keychain is locked')
  const stuck = phone()
  const forget = () => Promise.reject(new Error('disk'))
  await takeUp(answers(A), stuck.fetch, { ...stuck.steps, forget })
  assert.deepEqual(stuck.done, ['sign in to https://a.test with tok-a', REMOVED.old])
})
