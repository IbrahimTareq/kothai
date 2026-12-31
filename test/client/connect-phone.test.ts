// "Connect a phone", mounted for real against a stand-in server: when a code is
// asked for, what the QR holds, and what ends the waiting.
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
const page = { visibility: 'visible' }
Object.defineProperty(document, 'visibilityState', { get: () => page.visibility })
const at = (origin: string) => Object.assign(globalThis, { location: { origin } })

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { encode } = await import('uqr')
const { ConnectPhone } = await import('../../apps/web/components/settings/ConnectPhone.tsx')

type Key = { id: string; name: string; scope: 'full'; createdAt: string; lastUsedAt: null }
const key = (id: string, name: string): Key => ({ id, name, scope: 'full', createdAt: 'a', lastUsedAt: null })

// The stand-in server: how many codes it made, and whether it refuses to.
const server = { codes: 0, refuses: false }
globalThis.fetch = (async () => {
  if (server.refuses)
    return new Response(JSON.stringify({ error: 'The server is busy.', code: 'internal' }), { status: 500 })
  server.codes++
  return new Response(JSON.stringify({ code: `code-${server.codes}` }))
}) as typeof globalThis.fetch

const $ = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null
const text = () => $('#root')?.textContent ?? ''
const qr = () => $('svg[aria-label="QR code to connect a phone"] path')?.getAttribute('d') ?? null
const drawn = (url: string) =>
  encode(url, { border: 4 })
    .data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('')

// React keeps an element's handlers on the node; linkedom cannot type into one.
const props = (el: HTMLElement) =>
  (el as unknown as Record<string, Record<string, (e?: unknown) => void>>)[
    Object.keys(el).find(k => k.startsWith('__reactProps')) as string
  ]
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === label)
    assert.ok(button, `no "${label}" button`)
    props(button as unknown as HTMLElement).onClick()
  })
const type = (value: string) => act(async () => props($('input') as HTMLElement).onChange({ currentTarget: { value } }))
const wait = (ms: number) => act(async () => void test.mock.timers.tick(ms))

// The list as useKeys would hold it; a refresh brings it up to the server's.
async function open(origin: string, networkAddress: string | null = null) {
  test.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  Object.assign(server, { codes: 0, refuses: false })
  page.visibility = 'visible'
  at(origin)
  const list = {
    server: [key('k1', 'Laptop')],
    shown: null as Key[] | null,
    refreshes: 0,
    // How the next refreshes go: held until let go, or refused.
    holds: false,
    release: () => {},
    down: false,
    madeHere: undefined as string | undefined,
  }
  const root = createRoot($('#root') as Element)
  const render = () =>
    root.render(createElement(ConnectPhone, { keys: list.shown, madeHere: list.madeHere, refresh, networkAddress }))
  const refresh = async () => {
    list.refreshes++
    if (list.holds) await new Promise<void>(go => (list.release = go))
    if (list.down) throw new Error('down')
    list.shown = [...list.server]
    render()
  }
  await act(async () => render())
  const close = async () => {
    await act(async () => root.unmount())
    test.mock.timers.reset()
  }
  // What "New key…" on the same screen does: the list and `shown` change at once.
  const make = (made: Key) =>
    act(async () => {
      list.server.push(made)
      list.shown = [...list.server]
      list.madeHere = made.id
      render()
    })
  const forget = () =>
    act(async () => {
      list.madeHere = undefined
      render()
    })
  return { list, close, make, forget }
}

test('nothing is asked for until Show code is pressed', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  await wait(10_000)
  assert.deepEqual([server.codes, list.refreshes, qr()], [0, 0, null])
  await close()
})

test('the QR holds the address and the code, with what that address allows', async () => {
  const { close } = await open('http://192.168.1.5:5173')
  await press('Show code')
  assert.equal(qr(), drawn('http://192.168.1.5:5173/connect#code-1'))
  assert.match(text(), /Works once, for 5 minutes\..*Works on this Wi-Fi only\./)
  await close()
})

test('localhost asks for an address, then one code serves every edit', async () => {
  const { close } = await open('http://localhost:5173')
  await press('Show code')
  assert.match(text(), /Your phone can't open this address\. Enter the one it can use\./)
  assert.deepEqual([server.codes, qr()], [0, null])
  await type('ftp://x')
  assert.match(text(), /That isn't a web address\./)
  assert.equal(server.codes, 0)
  await type('http://203.0.113.5:5173')
  assert.equal(qr(), drawn('http://203.0.113.5:5173/connect#code-1'))
  assert.match(text(), /iPhones need an https address\./)
  await type('http://localhost:5173')
  assert.equal(qr(), null)
  await type('https://kothai.example.com')
  assert.equal(qr(), drawn('https://kothai.example.com/connect#code-1'))
  assert.equal(server.codes, 1)
  await close()
})

// The installer opens Kothai at localhost and knows what a phone would call it.
test('at localhost, an install that knows its network name needs nothing typed', async () => {
  const { close } = await open('http://localhost:5173', 'http://Mac.local:5173')
  await press('Show code')
  assert.equal(qr(), drawn('http://mac.local:5173/connect#code-1'))
  assert.match(text(), /Works on this Wi-Fi only\./)
  await close()
})

test('a key that appears while the code is live is the phone, and the waiting stops', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  // Made in another tab since Settings opened: not the phone.
  list.server.push(key('k2', 'Script'))
  await press('Show code')
  await wait(2000)
  assert.ok(qr())
  list.server.push(key('k3', 'Pixel'))
  page.visibility = 'hidden'
  const asked = list.refreshes
  await wait(4000)
  assert.equal(list.refreshes, asked, 'a hidden page asks for nothing')
  page.visibility = 'visible'
  await wait(2000)
  assert.match(text(), /Pixel connected/)
  assert.equal(qr(), null)
  await wait(10_000)
  assert.equal(list.refreshes, asked + 1)
  await close()
})

test('a code that runs out offers a new one, and asks for nothing until then', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  await press('Show code')
  await wait(5 * 60_000 - 1)
  assert.ok(qr())
  await wait(1)
  assert.match(text(), /This code has expired\./)
  assert.equal(qr(), null)
  const asked = list.refreshes
  await wait(10_000)
  assert.equal(list.refreshes, asked)
  await press('New code')
  assert.equal(qr(), drawn('http://192.168.1.5:5173/connect#code-2'))
  await close()
})

test('a code that could not be made says so and can be tried again', async () => {
  const { close } = await open('http://192.168.1.5:5173')
  server.refuses = true
  await press('Show code')
  assert.match(text(), /Could not make a code\. Check the server and try again\./)
  server.refuses = false
  await press('Try again')
  assert.equal(qr(), drawn('http://192.168.1.5:5173/connect#code-1'))
  await close()
})

test('closing the panel stops the waiting', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  await press('Show code')
  await press('Hide code')
  const asked = list.refreshes
  await wait(10_000)
  assert.equal(list.refreshes, asked)
  await close()
})

// A new code ends the one before it, so a panel closed while the list was still
// loading must not go on to make one.
test('closing the panel while the list loads asks for no code', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  list.holds = true
  await press('Show code')
  await press('Hide code')
  await act(async () => list.release())
  assert.equal(server.codes, 0)
  await close()
})

test('a key made on this screen is not the phone', async () => {
  const { list, close, make, forget } = await open('http://192.168.1.5:5173')
  await press('Show code')
  await make(key('k2', 'Script'))
  assert.ok(qr())
  // The token goes when another key is made or this one is removed.
  await forget()
  const asked = list.refreshes
  await wait(2000)
  assert.ok(qr())
  assert.equal(list.refreshes, asked + 1)
  list.server.push(key('k3', 'Pixel'))
  await wait(2000)
  assert.match(text(), /Pixel connected/)
  assert.doesNotMatch(text(), /Script connected/)
  await close()
})

test('one look that fails says nothing, and the waiting goes on', async () => {
  const { list, close } = await open('http://192.168.1.5:5173')
  await press('Show code')
  const shown = text()
  list.down = true
  await wait(2000)
  assert.equal(text(), shown)
  assert.ok(qr())
  list.down = false
  list.server.push(key('k2', 'Pixel'))
  await wait(2000)
  assert.match(text(), /Pixel connected/)
  await close()
})

// Kothai open on the phone itself, which cannot scan its own screen.
const onPhone = (yes: boolean) => Object.assign(globalThis, { matchMedia: yes ? () => ({ matches: true }) : undefined })
const link = () => $('a.btn')?.getAttribute('href') ?? null
const opens = (code: string) => `kothai://phone?server=https%3A%2F%2Fk.up.railway.app&code=${code}`

test('on a phone it is a link into the app, with no QR and no address to type', async () => {
  onPhone(true)
  const { list, close } = await open('https://k.up.railway.app')
  assert.match(text(), /Connect this phone/)
  assert.equal(server.codes, 0, 'nothing is made until it is asked for')
  await press('Connect…')
  assert.deepEqual([link(), qr(), $('input')], [opens('code-1'), null, null])
  assert.deepEqual(
    [...document.querySelectorAll('.phone-stores a')].map(a => [a.textContent, a.getAttribute('href')]),
    [
      ['Get for Android', 'https://getkothai.com/android'],
      ['Get for iPhone', 'https://getkothai.com/iphone'],
    ],
  )
  list.server.push(key('k2', 'iPhone'))
  await wait(2000)
  assert.match(text(), /iPhone connected/)
  assert.equal(link(), null)
  await close()
  onPhone(false)
})

// Getting the app from a store takes longer than a code lives.
test('on a phone, coming back after the code ran out finds a new one in the link', async () => {
  onPhone(true)
  const { list, close } = await open('https://k.up.railway.app')
  await press('Connect…')
  page.visibility = 'hidden'
  await wait(20 * 60_000)
  assert.equal(server.codes, 1, 'a page left behind makes no codes')
  page.visibility = 'visible'
  await wait(2000)
  assert.equal(link(), opens('code-2'))
  // Connected while the page was away, and longer ago than the code lived.
  page.visibility = 'hidden'
  list.server.push(key('k2', 'iPhone'))
  await wait(20 * 60_000)
  page.visibility = 'visible'
  await wait(4000)
  assert.match(text(), /iPhone connected/)
  await close()
  onPhone(false)
})
