// The end of first run, mounted for real: a new install that a phone can reach
// as it stands offers to connect one, and any other goes straight to the library.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Node strips types but not JSX and wants extensions (see gist.test.ts).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/web/'))
      for (const ext of ['.tsx', '.ts']) {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { FirstRun } = await import('../../apps/web/views/FirstRun.tsx')
const { isInstagramPost, isTikTokPost } = await import('../../apps/server/lib/ytdlp.ts')

const asked: string[] = []
const answers: Record<string, unknown> = { keys: [], 'phone-codes': { code: 'code-1' } }
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const route = String(url).split('/').pop() ?? ''
  asked.push(`${init?.method ?? 'GET'} ${route}`)
  const settings = { source: 'none', catalogue: [], endpoints: {}, envModels: {}, models: {} }
  return new Response(JSON.stringify(answers[route] ?? settings))
}) as typeof globalThis.fetch

const text = () => document.querySelector('#root')?.textContent ?? ''
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === label)
    assert.ok(button, `no "${label}" button in: ${text()}`)
    const props = Object.keys(button).find(k => k.startsWith('__reactProps')) as string
    ;(button as unknown as Record<string, { onClick: () => void }>)[props].onClick()
  })

async function start(origin: string, networkAddress: string | null = null) {
  asked.length = 0
  Object.assign(globalThis, { location: { origin } })
  let done = 0
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  await act(async () =>
    root.render(createElement(FirstRun, { networkAddress, onSave: async () => null, onDone: () => done++ })),
  )
  await press('Skip for now')
  return { done: () => done, close: () => act(async () => root.unmount()) }
}

const phones: [string, string, string | null][] = [
  ['an https address, as on Railway', 'https://k.up.railway.app', null],
  ['a home network address', 'http://192.168.1.5:5173', null],
  ['localhost, when the installer passed this computer’s name', 'http://localhost:5173', 'http://mac.local:5173'],
]
for (const [where, origin, network] of phones)
  test(`at ${where}, first run ends with the phone`, async () => {
    const { done, close } = await start(origin, network)
    assert.ok(!asked.includes('POST phone-codes'), 'no code before its screen')
    await press('Skip for now')
    assert.match(text(), /Put it on your phone/)
    assert.ok(document.querySelector('svg[aria-label="QR code to connect a phone"]'))
    assert.match(text(), /Scan it with your phone's camera\. Works once, for 5 minutes\./)
    assert.equal(document.querySelector('input'), null, 'the address is the one it is open at')
    assert.equal(done(), 0)
    await press('Go to your saves')
    assert.equal(done(), 1)
    await close()
  })

test('at an address a phone cannot use as it stands, no phone is offered', async () => {
  for (const origin of ['http://localhost:5173', 'http://box:5173']) {
    const { done, close } = await start(origin)
    await press('Go to your saves')
    assert.equal(done(), 1)
    assert.ok(!asked.includes('POST phone-codes'))
    await close()
  }
})

// On a phone the keyboard opened with the screen, over the links it offers.
test('the link box is ready to paste into, except on a touch screen', async t => {
  const input = Object.getPrototypeOf(document.createElement('input'))
  const focus = t.mock.method(input, 'focus', () => {})
  t.after(() => Object.assign(globalThis, { matchMedia: undefined }))
  for (const [touch, focused] of [
    [false, 1],
    [true, 0],
  ] as const) {
    focus.mock.resetCalls()
    Object.assign(globalThis, { matchMedia: (q: string) => ({ matches: touch && q === '(pointer: coarse)' }) })
    const { close } = await start('http://localhost:5173')
    assert.match(text(), /Save your first link/)
    assert.equal(focus.mock.callCount(), focused)
    await close()
  }
})

const service = (id: string, label: string, keyPrefixes: string[], servesEmbeddings = true) => ({
  ...{ id, label, keyPrefixes, servesEmbeddings, servesSpeech: id === 'openai', needsKey: true, note: '' },
})
const type = (value: string) =>
  act(async () => {
    const field = document.querySelector('input') as unknown as Record<string, { onChange: (e: unknown) => void }>
    const props = Object.keys(field).find(k => k.startsWith('__reactProps')) as string
    field[props].onChange({ target: { value } })
  })

test('a pasted key says whose it is, and connected says which service does what', async () => {
  const at = (providerId: string | null) => ({ configured: !!providerId, providerId })
  const endpoints = { llm: at('claude'), vision: at('claude'), embed: at(null), speech: at(null) }
  const catalogue = [service('openai', 'OpenAI', ['sk-proj-']), service('claude', 'Claude', ['sk-ant-'], false)]
  answers.settings = { source: 'file', catalogue, endpoints, envModels: {}, models: { speech: '' } }
  answers.ai = { provider: 'Claude', pictures: true, search: false, missing: [] }
  Object.assign(globalThis, { location: { origin: 'http://localhost:5173' } })
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  const props = { networkAddress: null, onSave: async () => null, onDone: () => {} }
  await act(async () => root.render(createElement(FirstRun, props)))

  await type('sk-abc')
  assert.equal(document.querySelector('[data-from]'), null, 'a key from nobody in particular lights nobody')
  await type('sk-ant-abc')
  assert.equal(document.querySelector('[data-from="true"]')?.textContent, 'Claude')
  assert.match(text(), /This key is from Claude\./)

  const form = document.querySelector('form') as unknown as Record<string, { onSubmit: (e: unknown) => void }>
  const handlers = Object.keys(form).find(k => k.startsWith('__reactProps')) as string
  await act(async () => form[handlers].onSubmit({ preventDefault() {} }))
  assert.equal(document.querySelector('h1')?.textContent, 'Claude is connected')
  const jobs = [...document.querySelectorAll('.onboarding-jobs li')]
  assert.deepEqual(
    jobs.map(j => [j.hasAttribute('data-off'), /: Claude/.test(j.textContent ?? '')]),
    [
      [false, true],
      [false, true],
      [true, false],
      [true, false],
    ],
    'it reads and describes; it neither searches by meaning nor transcribes',
  )
  await act(async () => root.unmount())
  delete answers.settings
})

test('an example goes in the box, and is saved only by Save', async () => {
  const saved: string[] = []
  Object.assign(globalThis, { location: { origin: 'http://localhost:5173' } })
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  const onSave = async (url: string) => {
    saved.push(url)
    return null
  }
  await act(async () => root.render(createElement(FirstRun, { networkAddress: null, onSave, onDone: () => {} })))
  await press('Skip for now')
  const picked: string[] = []
  for (const tile of document.querySelectorAll('[role="radio"]')) {
    const props = Object.keys(tile).find(k => k.startsWith('__reactProps')) as string
    const { onClick } = (tile as unknown as Record<string, { onClick: (e: unknown) => void }>)[props]
    await act(async () => onClick({ defaultPrevented: false }))
    picked.push(document.querySelector('input')?.getAttribute('value') ?? '')
  }
  assert.equal(new Set(picked.map(url => new URL(url).host)).size, 5, 'five links, each from somewhere else')
  // Spelled any other way, as from a profile, either is read as an ordinary page, which is a sign-in wall.
  assert.equal(picked.filter(isInstagramPost).length, 1)
  assert.equal(picked.filter(isTikTokPost).length, 1)
  assert.deepEqual(saved, [])
  await act(async () => root.unmount())
})
