// Pasting a key, mounted for real against a stand-in server.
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
const { useConnectAi } = await import('../../apps/web/data/useConnectAi.ts')

const asked: unknown[] = []
let answer: [number, unknown] = [200, {}]
globalThis.fetch = (async (_: string, init?: RequestInit) => {
  asked.push(JSON.parse(String(init?.body)))
  return Response.json(answer[1], { status: answer[0] })
}) as typeof globalThis.fetch

test('a key nobody recognises is asked about, and sent again with the answer', async () => {
  let ai!: ReturnType<typeof useConnectAi>
  const done: unknown[] = []
  const Probe = () => {
    ai = useConnectAi(c => {
      done.push(c)
    }, 'embed')
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  await act(async () => ai.setKey('sk-old'))
  answer = [400, { error: 'which?', code: 'unknown_key' }]
  await act(async () => ai.connect())
  assert.deepEqual([ai.asking, ai.error, ai.key], [true, null, 'sk-old'], 'asked, not told off, and the key is kept')

  answer = [400, { error: 'OpenAI refused that key.', code: 'key_refused' }]
  await act(async () => ai.connect({ providerId: 'openai' }))
  assert.deepEqual([ai.asking, ai.error, ai.key], [false, 'OpenAI refused that key.', 'sk-old'])

  answer = [200, { provider: 'OpenAI' }]
  await act(async () => ai.connect({ providerId: 'openai' }))
  assert.deepEqual(done, [{ provider: 'OpenAI' }])
  assert.equal(ai.key, '', 'the key is not left in the page')
  assert.deepEqual(asked, [
    { key: 'sk-old', role: 'embed' },
    { providerId: 'openai', key: 'sk-old', role: 'embed' },
    { providerId: 'openai', key: 'sk-old', role: 'embed' },
  ])
  await act(async () => root.unmount())
})
