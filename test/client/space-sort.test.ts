// "Sort my saves" on the Spaces page, mounted for real against a stand-in server.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { SpaceSort } from '@kothai/api'
import { parseHTML } from 'linkedom'
import ts from 'typescript'

// The app's imports leave the extension to Vite, and Node cannot run JSX.
registerHooks({
  resolve(specifier, context, next) {
    for (const ext of ['', '.ts', '.tsx']) {
      try {
        return next(specifier + ext, context)
      } catch (e) {
        if (!specifier.startsWith('.') || ext === '.tsx') throw e
      }
    }
    throw new Error(specifier)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const kept = new Map<string, string>()
const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, {
  window: globalThis,
  document,
  IS_REACT_ACT_ENVIRONMENT: true,
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { SpacesView } = await import('../../apps/web/views/Spaces.tsx')

const sort = (more: Partial<SpaceSort> = {}): SpaceSort => ({
  state: 'running',
  at: new Date().toISOString(),
  done: 0,
  total: 60,
  left: 0,
  spaces: [],
  undo: false,
  ...more,
})
const DONE: Partial<SpaceSort> = {
  undo: true,
  state: 'done',
  done: 60,
  spaces: [{ id: 's', name: 'Coffee', made: true, count: 60 }],
}

let now: SpaceSort | null
let refusal: { status: number; body: object } | null
let sent: string[]
let reloads: number
const wait = (ms = 0) => act(async () => void (await new Promise(r => setTimeout(r, ms))))
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  sent.push(`${init?.method ?? 'GET'} ${url.replace('/api/v1', '')}`)
  if (init?.method === 'POST' && refusal) return Response.json(refusal.body, { status: refusal.status })
  if (url.endsWith('/undo')) now = sort({ state: 'undone' })
  else if (init?.method === 'POST') now = sort()
  return Response.json({ sort: now })
}) as typeof fetch

let root: ReturnType<typeof createRoot>
async function mount() {
  root = createRoot(document.getElementById('root') as unknown as Element)
  const props = {
    spaces: [],
    createSpace: async () => assert.fail('no space is made by hand'),
    navigate: () => {},
    reloadSpaces: () => void reloads++,
  }
  await act(async () => root.render(createElement(SpacesView, props)))
  await wait()
}
beforeEach(() => {
  now = null
  refusal = null
  sent = []
  reloads = 0
  kept.clear()
})
afterEach(() => act(async () => root.unmount()))

const text = () => document.getElementById('root')?.textContent ?? ''
const button = (label: string) => {
  const all = [...document.querySelectorAll('button')]
  const found = all.find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
  assert.ok(found, `no "${label}" among ${all.map(b => b.textContent)}`)
  return found
}
const press = (label: string) =>
  act(
    async () =>
      void button(label).dispatchEvent(
        new (document.defaultView as never as typeof globalThis).Event('click', { bubbles: true }),
      ),
  )

test('a press is followed to its end, and the spaces are fetched then', async () => {
  await mount()
  await press('Sort my saves')
  await wait()
  assert.match(text(), /Choosing your spaces…/)
  assert.equal(button('Sort my saves').hasAttribute('disabled'), true)
  now = sort(DONE)
  await wait(2100)
  assert.match(text(), /Sorted 60 saves into 1 space\./)
  assert.equal(reloads, 1)
  const looks = sent.length
  await wait(2100)
  assert.equal(sent.length, looks, 'and it stops asking')
})

// The page said "Sorted 60 saves into 1 space" over "No spaces yet".
test('one that ended while the page was away has its spaces fetched on the way back', async () => {
  now = sort(DONE)
  await mount()
  assert.equal(reloads, 1)
})

test('a failed press still offers the undo of the one before', async () => {
  now = sort({ state: 'failed', undo: true })
  await mount()
  await press('Undo')
  assert.ok(sent.includes('POST /spaces/sort/undo'))
})

test('undo puts it back and fetches the spaces again', async () => {
  now = sort(DONE)
  await mount()
  await press('Undo')
  await wait()
  assert.match(text(), /Put back as it was\./)
  assert.deepEqual([sent[sent.length - 1], reloads], ['POST /spaces/sort/undo', 2])
})

test('dismissed, a finished sort is not shown again', async () => {
  now = sort(DONE)
  await mount()
  await press('Dismiss')
  assert.doesNotMatch(text(), /Sorted 60/)
  await act(async () => root.unmount())
  await mount()
  assert.doesNotMatch(text(), /Sorted 60/)
})

test('a refusal is said in its own words', async () => {
  refusal = { status: 409, body: { error: 'There is too little here to sort yet.', code: 'too_few' } }
  await mount()
  await press('Sort my saves')
  await wait()
  assert.match(text(), /There is too little here to sort yet\./)
})

test('a failed sort offers another go', async () => {
  now = sort({ state: 'failed', error: 'down' })
  await mount()
  assert.match(text(), /Sorting stopped, so nothing was changed\./)
  await press('Try again')
  assert.ok(sent.includes('POST /spaces/sort'))
})
