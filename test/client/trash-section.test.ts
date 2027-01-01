// The Trash page in Settings, mounted for real against a stand-in server: what
// a restore, one that comes too late, one that fails and emptying it leave on
// screen.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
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

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
// linkedom keeps no focus. As in a browser, <body> has it once the element that
// had it is gone or disabled.
let focused: Element | null = null
Object.defineProperty(document, 'activeElement', {
  get: () => (focused?.isConnected && !focused.hasAttribute('disabled') ? focused : document.body),
})
Object.getPrototypeOf(document.createElement('ul').constructor).prototype.focus = function (this: Element) {
  focused = this
}
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { TrashSection } = await import('../../apps/web/components/settings/TrashSection.tsx')

const entry = (id: string, over: object = {}) => ({
  id,
  type: 'link',
  url: `https://${id}.test/page`,
  title: `Title ${id}`,
  siteTitle: null,
  summary: '',
  category: '',
  note: '',
  tags: [],
  account: null,
  siteText: null,
  siteName: null,
  thumb: null,
  thumbRatio: null,
  slides: [],
  file: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  pending: false,
  fetched: true,
  deletedAt: '2026-12-20T00:00:00.000Z',
  daysLeft: 12,
  ...over,
})

const page = document.getElementById('root') as unknown as HTMLElement
let root: ReturnType<typeof createRoot>
let asked: string[]
let answers: Record<string, () => Response | Promise<Response>>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const what = `${init?.method ?? 'GET'} ${input.replace('/api/v1', '')}`
  asked.push(what)
  return answers[what]()
}) as typeof globalThis.fetch

beforeEach(() => {
  asked = []
  focused = null
  answers = {}
  root = createRoot(page)
})
afterEach(() => act(async () => root.unmount()))

const open = async (...items: object[]) => {
  answers['GET /trash'] = () => json({ items })
  await act(async () => root.render(createElement(TrashSection, { canEmpty: true })))
}
const buttons = () => [...page.querySelectorAll('button')]
const names = () => buttons().map(b => b.getAttribute('aria-label') ?? b.textContent)
const button = (name: string) => {
  const b = buttons().find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
  assert.ok(b, `no button ${name} in ${names().join(', ')}`)
  return b
}
const press = (name: string) =>
  act(async () => {
    button(name).focus()
    button(name).click()
  })
// Not assert.equal: a failure would print the whole document, and never finished.
const focusIsOn = (el: Element | null) =>
  assert.ok(document.activeElement === el, `focus is on ${document.activeElement?.outerHTML.slice(0, 80)}`)
const EMPTY = 'DELETE /trash?through=2026-12-20T00%3A00%3A00.000Z'

test('each entry says what it is and how long it has, and its button names it', async () => {
  await open(
    entry('a'),
    entry('b', { daysLeft: 1 }),
    entry('c', { daysLeft: 0, title: '' }),
    entry('d', { type: 'pdf', url: null, title: '' }),
  )
  assert.deepEqual(
    [...page.querySelectorAll('li')].map(li => [
      li.querySelector('.settings-row-title')?.textContent,
      li.querySelector('.settings-row-desc')?.textContent,
    ]),
    [
      ['Title a', '12 days left'],
      ['Title b', '1 day left'],
      ['c.test', 'Less than a day left'],
      ['PDF', '12 days left'],
    ],
  )
  assert.deepEqual(names(), ['Restore Title a', 'Restore Title b', 'Restore c.test', 'Restore PDF', 'Empty…'])
})

test('a picture is loaded only when it is scrolled to, and an image without a small one shows its own', async () => {
  await open(
    entry('a', { thumb: '/api/v1/files/1' }),
    entry('b'),
    entry('c', { type: 'image', file: '/api/v1/files/2' }),
    entry('d', { type: 'pdf', file: '/api/v1/files/3' }),
  )
  const pictures = [...page.querySelectorAll('img')]
  assert.deepEqual(
    pictures.map(i => [i.getAttribute('src'), i.getAttribute('loading')]),
    [
      ['/api/v1/files/1', 'lazy'],
      ['/api/v1/files/2', 'lazy'],
    ],
  )
})

test('an empty trash says so and offers nothing to empty', async () => {
  await open()
  assert.match(page.textContent ?? '', /Nothing in the trash/)
  assert.deepEqual(names(), [])
})

test('a list that did not load says so, not that the trash is empty', async () => {
  answers['GET /trash'] = () => json({ error: 'broken', code: 'internal' }, 500)
  await act(async () => root.render(createElement(TrashSection, { canEmpty: true })))
  assert.equal(page.querySelector('.row-error')?.textContent, 'broken')
  assert.doesNotMatch(page.textContent ?? '', /Nothing in the trash/)
})

test('restoring takes the entry out, and asks once however often it is pressed', async () => {
  await open(entry('a'), entry('b'))
  let done = (_: Response) => {}
  answers['POST /trash/a/restore'] = () => new Promise(resolve => (done = resolve))
  await press('Restore Title a')
  assert.equal(button('Restore Title a').hasAttribute('disabled'), true)
  await press('Restore Title a')
  await act(async () => done(json({ item: {} })))
  assert.deepEqual(asked, ['GET /trash', 'POST /trash/a/restore'])
  assert.deepEqual(names(), ['Restore Title b', 'Empty…'])
  assert.match(page.textContent ?? '', /Restored “Title a”/)
})

test('one that is no longer there goes from the list, and it says so', async () => {
  await open(entry('a'))
  answers['POST /trash/a/restore'] = () => json({ error: 'item not found', code: 'not_found' }, 404)
  await press('Restore Title a')
  assert.deepEqual(names(), [])
  assert.match(page.textContent ?? '', /No longer in the trash: “Title a”/)
  assert.match(page.textContent ?? '', /Nothing in the trash/)
})

test('a restore that fails says so and leaves the entry to try again', async () => {
  await open(entry('a'))
  answers['POST /trash/a/restore'] = () => json({ error: 'disk full', code: 'internal' }, 500)
  await press('Restore Title a')
  assert.equal(page.querySelector('li .row-error')?.textContent, 'disk full')
  answers['POST /trash/a/restore'] = () => json({ item: {} })
  await press('Restore Title a')
  assert.equal(page.querySelector('.row-error'), null)
  assert.deepEqual(names(), [])
})

test('emptying asks first, says how many go, and asks the server once', async () => {
  await open(entry('a'), entry('b'), entry('c'))
  answers['POST /trash/a/restore'] = () => json({ item: {} })
  await press('Restore Title a')
  await press('Empty…')
  assert.deepEqual(asked, ['GET /trash', 'POST /trash/a/restore'])
  assert.match(page.querySelector('.confirm-q')?.textContent ?? '', /\b2 items\b.*This cannot be undone\./)
  let done = (_: Response) => {}
  answers[EMPTY] = () => new Promise(resolve => (done = resolve))
  assert.equal(document.activeElement?.textContent, 'Cancel', 'Enter pressed twice must not empty it')
  answers['GET /trash'] = () => json({ items: [] })
  await press('Empty trash')
  assert.equal(button('Restore Title b').hasAttribute('disabled'), true)
  await press('Emptying…')
  await act(async () => done(json({ deleted: 2 })))
  assert.deepEqual(asked.slice(2), [EMPTY, 'GET /trash'])
  assert.deepEqual(names(), [])
  assert.equal(document.activeElement?.textContent, 'Nothing in the trash')
})

// The third was deleted on a phone since the page was opened: "Delete 2 items
// for good?" took it as well.
test('emptying names the newest entry shown, and then lists what arrived meanwhile', async () => {
  await open(entry('b', { deletedAt: '2026-12-21T10:00:00.123Z' }), entry('a'))
  answers['GET /trash'] = () => json({ items: [entry('c', { deletedAt: '2026-12-22T00:00:00.000Z' })] })
  answers['DELETE /trash?through=2026-12-21T10%3A00%3A00.123Z'] = () => json({ deleted: 2 })
  await press('Empty…')
  await press('Empty trash')
  assert.deepEqual(asked, ['GET /trash', 'DELETE /trash?through=2026-12-21T10%3A00%3A00.123Z', 'GET /trash'])
  assert.deepEqual(names(), ['Restore Title c', 'Empty…'])
  focusIsOn(page.querySelector('.trash-list'))
})

test('Cancel puts focus back on the button that asked', async () => {
  await open(entry('a'))
  await press('Empty…')
  await press('Cancel')
  focusIsOn(button('Empty…'))
  assert.deepEqual(asked, ['GET /trash'])
})

test('emptying that fails says so and keeps the list', async () => {
  await open(entry('a'))
  answers[EMPTY] = () => json({ error: 'disk full', code: 'internal' }, 500)
  await press('Empty…')
  assert.match(page.querySelector('.confirm-q')?.textContent ?? '', /\b1 item\b/)
  await press('Empty trash')
  assert.equal(page.querySelector('.row-error')?.textContent, 'disk full')
  assert.deepEqual(names(), ['Restore Title a', 'Empty…'])
  focusIsOn(button('Empty…'))
})
