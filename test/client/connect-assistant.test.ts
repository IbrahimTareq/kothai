// "Connect an assistant" on the Phone & keys page, mounted for real against a
// stand-in server: the one key it makes, shown once as a command and an
// address, and the warning when Claude's cloud cannot reach this Kothai.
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
const at = (origin: string) => {
  const { protocol, hostname } = new URL(origin)
  Object.assign(globalThis, { location: { origin, protocol, hostname } })
}

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { AccessSection } = await import('../../apps/web/components/settings/AccessSection.tsx')

type Key = { id: string; name: string; scope: string; createdAt: string; lastUsedAt: string | null }
const server = { keys: [] as Key[], asked: [] as string[], made: [] as unknown[] }
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = new URL(input, 'http://h')
  const method = init?.method ?? 'GET'
  server.asked.push(`${method} ${url.pathname}`)
  const answer = (body: unknown) => new Response(JSON.stringify(body))
  if (method === 'GET') return answer(server.keys)
  if (method === 'POST') {
    const body = JSON.parse(String(init?.body))
    server.made.push(body)
    const n = 122 + server.made.length
    const key = { id: `k${n}`, name: body.name, scope: body.scope, createdAt: 'b', lastUsedAt: null }
    server.keys.push(key)
    return answer({ key, token: `tok-${n}` })
  }
  server.keys = server.keys.filter(k => url.pathname !== `/api/v1/keys/${k.id}`)
  return answer({ ok: true })
}) as typeof globalThis.fetch

// The async clipboard, so a copy that works says "Copied".
const clipboard: string[] = []
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText: async (t: string) => void clipboard.push(t) } },
})

const $ = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null
const text = () => $('#root')?.textContent ?? ''
const values = () => [...document.querySelectorAll('input')].map(i => (i as unknown as HTMLInputElement).value)
const props = (el: Element) =>
  (el as unknown as Record<string, Record<string, (e?: unknown) => unknown>>)[
    Object.keys(el).find(k => k.startsWith('__reactProps')) as string
  ]
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === label)
    assert.ok(button, `no "${label}" button`)
    await props(button).onClick()
  })

async function open(origin: string, keys: Key[] = []) {
  at(origin)
  Object.assign(server, { keys, asked: [], made: [] })
  const root = createRoot($('#root') as Element)
  await act(async () => root.render(createElement(AccessSection)))
  return () => act(async () => root.unmount())
}

const COMMAND =
  'claude mcp add --transport http kothai https://kothai.example.com/mcp --header "Authorization: Bearer tok-123"'
const WARNING =
  "Claude on the web and phone can't reach this address. It needs a public https address (see Remote access)."

test('making an assistant key shows the command and the address once', async () => {
  let close = await open('https://kothai.example.com')
  await press('Connect…')
  assert.ok(values().includes('Claude'), 'the name starts as Claude')
  await press('Make key')
  assert.deepEqual(server.made, [{ name: 'Claude', scope: 'mcp' }])
  assert.ok(values().includes(COMMAND), 'the Claude Code command')
  assert.ok(values().includes('https://kothai.example.com/mcp/tok-123'), 'the secret address')
  assert.match(text(), /Anyone with this address can read your library until you remove it\./)
  assert.equal(values().filter(v => v === 'tok-123').length, 0, 'not shown a third time as a bare token')
  assert.ok(!text().includes(WARNING))
  await close()

  close = await open('https://kothai.example.com', server.keys)
  assert.ok(!values().some(v => v.includes('tok-123')), 'gone once Settings closes')
  assert.ok(!text().includes('tok-123'))
  await close()
})

test('a non-https address shows the warning', async () => {
  for (const origin of [
    'http://localhost:5173',
    'http://kothai.example.com',
    'https://192.168.1.5',
    'https://127.0.0.1',
  ]) {
    const close = await open(origin)
    await press('Connect…')
    await press('Make key')
    assert.ok(text().includes(WARNING), origin)
    await close()
  }
})

test('mcp keys are listed and removable', async () => {
  const close = await open('https://kothai.example.com', [
    { id: 'k1', name: 'Shortcut', scope: 'save', createdAt: 'a', lastUsedAt: null },
    { id: 'k3', name: 'Claude', scope: 'mcp', createdAt: 'a', lastUsedAt: null },
  ])
  assert.match(text(), /Claude.*Assistant · never used/)
  assert.ok(!/\bmcp\b/.test(text()), 'never the raw scope word')
  const rows = [...document.querySelectorAll('.settings-row')]
  const claude = rows.find(r => r.querySelector('.settings-row-title')?.textContent === 'Claude')
  const remove = [...(claude?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Remove')
  assert.ok(remove)
  await act(async () => props(remove).onClick())
  await press('Remove key')
  assert.ok(server.asked.includes('DELETE /api/v1/keys/k3'))
  assert.ok(!text().includes('Assistant · never used'))
  await close()
})

test('a second key copies as new: neither button still says Copied', async () => {
  const close = await open('https://kothai.example.com')
  await press('Connect…')
  await press('Make key')
  await press('Copy')
  assert.ok(
    [...document.querySelectorAll('button')].some(b => b.textContent === 'Copied'),
    'the first copy worked',
  )
  await press('Connect…')
  await press('Make key')
  assert.ok(values().includes('https://kothai.example.com/mcp/tok-124'))
  const copies = [...document.querySelectorAll('button')].filter(b => /^Cop/.test(b.textContent ?? ''))
  assert.deepEqual(
    copies.map(b => b.textContent),
    ['Copy', 'Copy'],
  )
  assert.deepEqual(
    copies.map(b => b.getAttribute('aria-label')),
    ['Copy the Claude Code command', 'Copy the secret address'],
  )
  await close()
})
