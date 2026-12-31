// The sign-in and setup pages carry their own styles, so nothing but this keeps
// them in step with the app: they had drifted to another radius, weight, red and
// tracked-caps labels by the time the app was redesigned (2026-12-22).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { loadThemes, resolve } from '../../scripts/token-colors.ts'
import { signInPage } from '../../apps/server/accounts/pages.ts'
import brands from '../../apps/web/components/brands.json' with { type: 'json' }
import { call } from '../helpers/call.ts'
import { fresh } from '../helpers/library.ts'

const tokens = loadThemes(fileURLToPath(new URL('../../apps/web/styles/foundation/tokens.css', import.meta.url)))
const html = signInPage('sign-in')
const declared = (block: RegExp) =>
  Object.fromEntries([...html.match(block)![1].matchAll(/(--[a-z0-9-]+):([^;}]+)/g)].map(m => [m[1], m[2]]))

test("the sign-in page's colours are the app's, in both themes", () => {
  const dark = declared(/:root\{([^}]*)\}/)
  const light = { ...dark, ...declared(/:root\[data-theme="light"\]\{([^}]*)\}/) }
  assert.ok(Object.keys(dark).length >= 6)
  for (const name of Object.keys(dark)) {
    assert.deepEqual(resolve(name, dark), resolve(name, tokens.dark), `${name} in dark`)
    assert.deepEqual(resolve(name, light), resolve(name, tokens.light), `${name} in light`)
  }
})

// Nobody is signed in to fetch the app's file, so the page has a copy of it.
test("the name on the server's pages is the app's wordmark", () => {
  const drawn = (svg: string) => svg.match(/<path[^>]* d="([^"]+)"/)?.[1]
  const wordmark = drawn(readFileSync(new URL('../../public/wordmark.svg', import.meta.url), 'utf8'))
  assert.ok(wordmark)
  for (const door of ['sign-in', 'setup', 'upgrade', 'reset', 'phone'] as const) {
    assert.equal(drawn(signInPage(door)), wordmark, door)
    assert.match(signInPage(door), /<h1><svg[^>]* aria-label="Kothai"/, door)
  }
})

// The app is dark until someone picks light, whatever the system says. The page
// followed the system instead, so signing in could flip the whole screen.
test('the sign-in page opens in the theme the app will open in', () => {
  assert.match(html, /localStorage\.getItem\('kothai-theme'\)/)
  assert.doesNotMatch(html, /prefers-color-scheme/)
})

test('the connect page is served signed in or not', async () => {
  fresh()
  for (const headers of [{}, { cookie: '' }] as Record<string, string>[]) {
    const r = await call('GET', '/connect', undefined, headers)
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type') ?? '', /^text\/html/)
    assert.match(r.text, /Open in Kothai/)
  }
})

// The code is after `#` so that no server or proxy log holds it. Anything on the
// page that can make a request could undo that.
test('the connect page never sends the code to the server', () => {
  assert.match(signInPage('phone'), /Open in Kothai/)
  assert.doesNotMatch(signInPage('phone'), /fetch\(|XMLHttpRequest|sendBeacon|<form|innerHTML/)
})

// The page's own script, run against the few things it touches. The elements
// start as the markup has them, so what is hidden before the script runs counts.
function openedBy(hash: string, touch = true, events: Record<string, () => void> = {}, reload = () => {}) {
  const html = signInPage('phone')
  const body = html.slice(html.indexOf('<body>'))
  const made = Object.fromEntries(
    [...body.matchAll(/<[a-z]+ [^>]*id="([\w-]+)"[^>]*>/g)].map(([tag, id]) => [
      id,
      { hidden: / hidden\b/.test(tag), href: '' },
    ]),
  )
  const location = Object.freeze({ hash, origin: 'http://192.168.1.5:5173', reload })
  const context = {
    location,
    document: { getElementById: (id: string) => made[id] },
    matchMedia: (query: string) => ({ matches: touch && query === '(pointer: coarse)' }),
    encodeURIComponent,
    addEventListener: (event: string, run: () => void) => {
      events[event] = run
    },
  }
  // Strict, or a write to the frozen `location` is dropped without a word.
  vm.runInNewContext(`'use strict';${body.match(/<script>([\s\S]*?)<\/script>/)![1]}`, context)
  assert.equal(context.location, location)
  return { linked: !made.connect.hidden, scan: !made.scan.hidden, href: made.open.href }
}

const code = 'Ab1_-'.repeat(8)

// A script that opened the app by itself, without a tap, fails in openedBy:
// `location` is frozen, with no `assign` or `replace`, and must not be swapped.
test('a code on a phone becomes a link to the app, which only a tap follows', () => {
  assert.deepEqual(openedBy(`#${code}`), {
    linked: true,
    scan: false,
    href: `kothai://phone?server=http%3A%2F%2F192.168.1.5%3A5173&code=${code}`,
  })
})

test('with no code, a code that is not one, or no touch screen, it says where to scan', () => {
  const elsewhere = { linked: false, scan: true, href: '' }
  for (const hash of ['', '#', `#${'a'.repeat(19)}`, `#${'a'.repeat(101)}`, `#${code}&server=https://evil.test`])
    assert.deepEqual(openedBy(hash), elsewhere, hash)
  assert.deepEqual(openedBy(`#${code}`, false), elsewhere)
})

// Only what follows `#` differs between two codes from one address, and a
// browser does not load a page again for that: the link kept the old code.
test('a new code in the same tab replaces the old one', () => {
  const events: Record<string, () => void> = {}
  let reloads = 0
  openedBy(`#${code}`, true, events, () => reloads++)
  events.hashchange()
  assert.equal(reloads, 1)
})

test('the connect page says where to get the app', () => {
  const page = signInPage('phone')
  for (const [phone, mark, label] of [
    ['android', brands.android, 'Get for Android'],
    ['iphone', brands.apple, 'Get for iPhone'],
  ]) {
    const [, drawn, said] =
      page.match(new RegExp(`href="https://getkothai\\.com/${phone}"[^>]*>.*?<path d="([^"]+)"/></svg>([^<]+)<`)) ?? []
    assert.equal(said, label)
    assert.equal(drawn, mark, `${phone} wears the app's own mark`)
  }
})

// The setup page's script, run against the few things it touches.
function settingUp(hash: string) {
  const page = signInPage('setup')
  const body = page.slice(page.indexOf('<body>'))
  const listeners: Record<string, () => void> = {}
  type Part = { hidden: boolean; value: string; code?: Part; focus(): void; select(): void; addEventListener: unknown }
  const made: Record<string, Part> = {}
  for (const [, id] of body.matchAll(/ id="([\w-]+)"/g))
    made[id] = {
      hidden: false,
      value: '',
      focus() {},
      select() {},
      addEventListener: (event: string, run: () => void) => {
        listeners[`${id} ${event}`] = run
      },
    }
  made.f.code = made.code
  let reloads = 0
  vm.runInNewContext(`'use strict';${body.match(/<script>([\s\S]*?)<\/script>/)![1]}`, {
    location: Object.freeze({ hash, reload: () => reloads++ }),
    document: { getElementById: (id: string) => made[id] },
    decodeURIComponent,
    addEventListener: (event: string, run: () => void) => {
      listeners[event] = run
    },
  })
  return {
    listeners,
    reloads: () => reloads,
    code: made.code.value,
    shown: () => ['link', 'f', 'code-field'].filter(id => !made[id].hidden),
  }
}

test('the setup link asks only for an email and password', () => {
  const page = settingUp('#setup=from%20the%20installer')
  assert.equal(page.code, 'from the installer')
  assert.deepEqual(page.shown(), ['f'])
})

// It asked for a "setup code" there, which read as one more step of the setup.
test('without the link, setup asks for the link, and a code only on request', () => {
  for (const hash of ['', '#setup=', '#setup=%']) {
    const page = settingUp(hash)
    assert.deepEqual(page.shown(), ['link', 'code-field'], hash)
    page.listeners['type click']()
    assert.deepEqual(page.shown(), ['f', 'code-field'], hash)
  }
})

// Pasted into the tab that asked for it, the link changes only what follows `#`.
test('the setup link opened in the same tab is taken', () => {
  const page = settingUp('')
  page.listeners.hashchange()
  assert.equal(page.reloads(), 1)
})
