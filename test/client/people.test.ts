// Sharing a library, in Settings, mounted for real against a stand-in server: the
// link that invites someone, removing them, what an invited person is not shown,
// and changing a password.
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
const { SettingsView } = await import('../../apps/web/views/Settings.tsx')

const day = 24 * 60 * 60 * 1000
const from = (ms: number) => new Date(Date.now() + ms).toISOString()
const owner = { id: 'o', email: 'owner@example.com', owner: true, joinedAt: from(-day) }
const anna = { id: 'a', email: 'anna@example.com', owner: false, joinedAt: from(-day) }
const server = { members: [owner], invites: [] as { id: string }[], asked: [] as string[], password: 'old password' }
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const asked = `${init?.method ?? 'GET'} ${new URL(input, 'http://h').pathname}`
  server.asked.push(asked)
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  if (asked === 'GET /api/v1/members') return answer({ members: server.members, invites: server.invites })
  if (asked === 'GET /api/v1/keys') return answer([])
  if (asked === 'POST /api/v1/invites') {
    const invite = { id: 'i', createdAt: from(0), expiresAt: from(7 * day) }
    server.invites = [invite]
    return answer({ invite, token: 'tok' })
  }
  if (asked === 'DELETE /api/v1/invites/i') server.invites = []
  if (asked === 'DELETE /api/v1/members/a') server.members = [owner]
  if (asked === 'PUT /api/v1/account/password' && JSON.parse(String(init?.body)).current !== server.password)
    return answer({ error: 'That is not your current password.', code: 'wrong_password' }, 403)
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

async function open(
  nav: string,
  { as = owner, origin = 'https://kothai.example.com', network = null as string | null } = {},
) {
  at(origin)
  server.asked = []
  const root = createRoot($('#root') as Element)
  const noop = () => {}
  const shown = { nav, navigate: noop, theme: 'dark', setTheme: noop, networkAddress: network, account: as } as const
  await act(async () => root.render(createElement(SettingsView, shown)))
  return () => act(async () => root.unmount())
}

test('an invitation is a link shown once, which can be taken back', async () => {
  let close = await open('settings:people')
  await press('Make a link')
  assert.deepEqual(values(), ['https://kothai.example.com/join#tok'])
  assert.match(text(), /Invitation not used yetMade just now · 7 days left/i)
  await close()
  close = await open('settings:people')
  assert.deepEqual(values(), [], 'gone once Settings closes')
  await press('Cancel')
  assert.doesNotMatch(text(), /Invitation not used yet/)
  await close()
})

// The person invited is at another computer, where localhost is their own.
test('at localhost the link names the address others can open, or says there is none', async () => {
  const origin = 'http://localhost:5173'
  let close = await open('settings:people', { origin, network: 'http://mac.local:5173' })
  await press('Make a link')
  assert.deepEqual(values(), ['http://mac.local:5173/join#tok'])
  assert.match(text(), /It opens on this Wi-Fi only\./)
  await close()
  close = await open('settings:people', { origin })
  await press('Make a link')
  assert.match(text(), /This link opens on this computer only\./)
  await close()
  server.invites = []
})

test('someone is removed only once that is confirmed, and the owner cannot be', async () => {
  server.members = [owner, anna]
  const close = await open('settings:people')
  const removes = [...document.querySelectorAll('button')].filter(b => b.textContent === 'Remove')
  assert.equal(removes.length, 1)
  await press('Remove')
  assert.ok(!server.asked.some(a => a.startsWith('DELETE')))
  await press('Remove person')
  assert.ok(server.asked.includes('DELETE /api/v1/members/a'))
  assert.doesNotMatch(text(), /anna@example\.com/)
  await close()
})

test('someone invited is not shown the owner’s pages, by the index or by address', async () => {
  let close = await open('settings', { as: anna })
  const links = [...document.querySelectorAll('.settings-link .settings-row-title')].map(t => t.textContent)
  assert.deepEqual(links, ['Import', 'Trash', 'Phone & keys'])
  assert.match(text(), /You sign in as anna@example\.com\./)
  // Each would be refused.
  assert.deepEqual(server.asked, ['GET /api/v1/keys'])
  await close()
  for (const nav of ['settings:ai', 'settings:backups', 'settings:people']) {
    close = await open(nav, { as: anna })
    assert.equal($('h1')?.textContent, 'Settings', nav)
    await close()
  }
})

test('a password is changed, and a wrong current one is said without losing what was typed', async () => {
  const close = await open('settings', { as: anna })
  await press('Change…')
  const fill = async (words: string[]) => {
    for (const [i, value] of words.entries())
      await act(async () => props(document.querySelectorAll('input')[i]).onChange({ currentTarget: { value } }))
  }
  const submit = () => act(async () => void (await props($('form') as Element).onSubmit({ preventDefault() {} })))
  await fill(['a guess', 'a new password'])
  await submit()
  assert.match(text(), /That is not your current password\./)
  assert.ok($('form'))
  await fill(['old password'])
  await submit()
  assert.match(text(), /Password changed\. Your other browsers are signed out\./)
  assert.equal($('form'), null)
  await close()
})
