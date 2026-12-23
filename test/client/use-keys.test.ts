// Keys in Settings, mounted for real against a stand-in server: a new key's
// token is shown once, and is gone when that key is removed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { parseHTML } from 'linkedom'

// The app's imports leave the extension to Vite.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (e) {
      if (!specifier.startsWith('.')) throw e
      return next(`${specifier}.ts`, context)
    }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useKeys } = await import('../../apps/web/data/useKeys.ts')

const stored = [{ id: 'k1', name: 'Capture token', scope: 'save', createdAt: 'a', lastUsedAt: null }]
const asked: string[] = []
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = new URL(input, 'http://h')
  const method = init?.method ?? 'GET'
  asked.push(`${method} ${url.pathname}`)
  const answer = (body: unknown) => new Response(JSON.stringify(body))
  if (method === 'GET') return answer(stored)
  if (method === 'POST') {
    const { name, scope } = JSON.parse(String(init?.body))
    return answer({ key: { id: 'k2', name, scope, createdAt: 'b', lastUsedAt: null }, token: 'secret-token' })
  }
  return answer({ ok: true })
}) as typeof globalThis.fetch

test('a new key is listed and its token shown; removing it forgets the token', async () => {
  let keys: ReturnType<typeof useKeys> | undefined
  const Probe = () => {
    keys = useKeys()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  assert.deepEqual(
    keys?.keys?.map(k => k.name),
    ['Capture token'],
  )
  let made: boolean | undefined
  await act(async () => {
    made = await keys?.create('Phone', 'full')
  })
  assert.equal(made, true)
  assert.deepEqual(
    keys?.keys?.map(k => [k.name, k.scope]),
    [
      ['Capture token', 'save'],
      ['Phone', 'full'],
    ],
  )
  assert.deepEqual(keys?.shown, { id: 'k2', token: 'secret-token' })
  await act(async () => keys?.remove('k2'))
  assert.equal(keys?.shown, null)
  assert.deepEqual(
    keys?.keys?.map(k => k.id),
    ['k1'],
  )
  assert.deepEqual(asked, ['GET /api/v1/keys', 'POST /api/v1/keys', 'DELETE /api/v1/keys/k2'])
  await act(async () => root.unmount())
})

// The section cleared the typed name whether or not the key was made, because
// the error was caught inside: a refused key lost what the person typed.
test('a key the server refuses says so, so the name can be kept', async () => {
  const real = globalThis.fetch
  globalThis.fetch = (async (_: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(JSON.stringify({ error: 'no', code: 'internal' }), { status: 500 })
      : new Response('[]')) as typeof globalThis.fetch
  let keys: ReturnType<typeof useKeys> | undefined
  const Probe = () => {
    keys = useKeys()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  let made: boolean | undefined
  await act(async () => {
    made = await keys?.create('Phone', 'full')
  })
  assert.equal(made, false)
  assert.ok(keys?.error)
  await act(async () => root.unmount())
  globalThis.fetch = real
})

// A phone makes its key by itself, so the list has to be asked for again. The
// token on screen is shown only once: a reload must not take it away.
test('a key made elsewhere shows up on refresh, and a shown token survives it', async () => {
  let keys: ReturnType<typeof useKeys> | undefined
  const Probe = () => {
    keys = useKeys()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  await act(async () => keys?.create('Laptop', 'full'))
  stored.push({ id: 'k3', name: 'Pixel', scope: 'full', createdAt: 'c', lastUsedAt: null })
  await act(async () => keys?.refresh())
  assert.deepEqual(
    keys?.keys?.map(k => k.name),
    ['Capture token', 'Pixel'],
  )
  assert.deepEqual(keys?.shown, { id: 'k2', token: 'secret-token' })
  await act(async () => root.unmount())
})

// The list arrived two seconds later and "Could not load your keys." stayed
// beside it.
test('a refresh that works clears the error from a load that did not', async () => {
  const real = globalThis.fetch
  globalThis.fetch = (async () => {
    throw new Error('down')
  }) as typeof globalThis.fetch
  let keys: ReturnType<typeof useKeys> | undefined
  const Probe = () => {
    keys = useKeys()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  assert.ok(keys?.error)
  globalThis.fetch = real
  await act(async () => keys?.refresh())
  assert.ok(keys?.keys?.length)
  assert.equal(keys?.error, null)
  await act(async () => root.unmount())
})

test('a refresh leaves the error from a key that could not be made', async () => {
  const real = globalThis.fetch
  globalThis.fetch = (async (_: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(JSON.stringify({ error: 'no room', code: 'internal' }), { status: 500 })
      : new Response('[]')) as typeof globalThis.fetch
  let keys: ReturnType<typeof useKeys> | undefined
  const Probe = () => {
    keys = useKeys()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  await act(async () => {
    await keys?.create('Phone', 'full')
  })
  await act(async () => keys?.refresh())
  assert.equal(keys?.error, 'no room')
  await act(async () => root.unmount())
  globalThis.fetch = real
})
