// "Worth another look", mounted for real against a stand-in server: the row, what
// Hide sends, and what a delete, its Undo and a page left open do to it.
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
class NoResize {
  observe() {}
  disconnect() {}
}
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: NoResize })
// linkedom lays nothing out and keeps no focus. The board draws no card without
// a width, and <body> has focus once the element that had it is gone.
let focused: Element | null = null
Object.defineProperty(document, 'activeElement', { get: () => (focused?.isConnected ? focused : document.body) })
const element = Object.getPrototypeOf(document.createElement('ul').constructor).prototype
Object.assign(element, {
  focus(this: Element) {
    focused = this
  },
  scrollTo() {},
  scrollTop: 0,
  getBoundingClientRect: () => ({ top: 0, height: 100 }),
})
for (const side of ['clientWidth', 'clientHeight']) Object.defineProperty(element, side, { get: () => 1200 })

// linkedom's own: Node's is not dispatched to its elements.
const { Event: Happening } = document.defaultView as unknown as { Event: typeof Event }

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useBringBack } = await import('../../apps/web/data/useBringBack.ts')
const { BringBack } = await import('../../apps/web/components/BringBack.tsx')

const pick = (id: string) => ({
  item: {
    id,
    type: 'link',
    title: `Title ${id}`,
    tags: [],
    slides: [],
    note: '',
    createdAt: '2025-06-10T12:00:00.000Z',
  },
  because: { id: `why-${id}`, title: `New ${id}`, createdAt: '2025-08-20T12:00:00.000Z' },
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const page = document.getElementById('root') as unknown as HTMLElement
let root: ReturnType<typeof createRoot>
let sent: string[]
let answer: () => Response | Promise<Response>
let hiding: () => Response | Promise<Response>
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const asked = `${init?.method ?? 'GET'} ${input.replace('/api/v1', '')}`
  sent.push(init?.body ? `${asked} ${init.body}` : asked)
  return asked === 'GET /bring-back' ? answer() : hiding()
}) as typeof globalThis.fetch

let row: ReturnType<typeof useBringBack>
let opened: string[]
const Page = ({ active }: { active: boolean }) => {
  row = useBringBack(active)
  return createElement(BringBack, { picks: row.picks, onExpand: i => opened.push(i.id), onHide: () => void row.hide() })
}
const show = (active = true) => act(async () => root.render(createElement(Page, { active })))
const week = (ids: string, monday = '2026-12-21') => {
  answer = () => json({ week: monday, picks: ids.split(' ').filter(Boolean).map(pick) })
}
const titles = () => [...page.querySelectorAll('.bring-title')].map(t => t.textContent)

beforeEach(() => {
  sent = []
  opened = []
  hiding = () => json({ ok: true })
  root = createRoot(page)
})
afterEach(() => act(async () => root.unmount()))

test('three saves with their reasons', async () => {
  week('a b c')
  await show()
  assert.equal(page.querySelector('h2')?.textContent, 'Worth another look')
  assert.deepEqual(titles(), ['Title a', 'Title b', 'Title c'])
  assert.match(page.querySelector('.bring-why')?.textContent ?? '', /^Like “New a”, saved 20 Aug/)
  const tile = page.querySelectorAll('.bring-tile')[1] as HTMLAnchorElement
  assert.equal(tile.getAttribute('href'), '/item/b')
  await act(async () => void tile.dispatchEvent(new Happening('click', { bubbles: true, cancelable: true })))
  assert.deepEqual(opened, ['b'])
})

test('no picks, or a failed request, draws nothing', async () => {
  week('')
  await show()
  assert.equal(page.querySelector('.bring'), null)
  answer = () => json({ error: 'down', code: 'x' }, 500)
  await show(false)
  await show()
  assert.equal(page.querySelector('.bring'), null)
})

test('Hide sends the week it was shown for, and the row is back when that fails', async () => {
  week('a')
  await show()
  await act(async () => row.hide())
  assert.equal(sent[sent.length - 1], 'POST /bring-back/hide {"week":"2026-12-21"}')
  assert.deepEqual(titles(), [])
  await show(false)
  await show()
  hiding = () => json({ error: 'down', code: 'x' }, 500)
  await act(async () => assert.rejects(row.hide()))
  assert.deepEqual(titles(), ['Title a'])
})

test('an answer from before the row was hidden does not bring it back', async () => {
  week('a')
  await show()
  let give = (_: Response) => {}
  answer = () =>
    new Promise(resolve => {
      give = resolve
    })
  await show(false)
  await show()
  await act(async () => row.hide())
  await act(async () => give(json({ week: '2026-12-21', picks: [pick('a')] })))
  assert.deepEqual(titles(), [])
})

test('a deleted pick goes, and Undo puts it back in its place', async () => {
  week('a b c')
  await show()
  await act(async () => row.drop('b'))
  assert.deepEqual(titles(), ['Title a', 'Title c'])
  // The delete waits out its Undo, so the server still sends it.
  await show(false)
  await show()
  assert.deepEqual(titles(), ['Title a', 'Title c'])
  await act(async () => row.restore('b'))
  assert.deepEqual(titles(), ['Title a', 'Title b', 'Title c'])
})

test('coming back to the page, or to the board, asks again', async () => {
  week('a')
  await show()
  week('d', '2026-12-28')
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  await act(async () => void document.dispatchEvent(new Happening('visibilitychange')))
  assert.deepEqual(titles(), ['Title d'])
  week('e', '2027-01-04')
  await show(false)
  await show()
  assert.deepEqual(titles(), ['Title e'])
})

test('once a delete has landed the pick is forgotten, so one restored from the trash shows', async () => {
  week('a b')
  await show()
  await act(async () => row.drop('a'))
  await act(async () => row.forget('a'))
  assert.deepEqual(titles(), ['Title b'])
  await show(false)
  await show()
  assert.deepEqual(titles(), ['Title a', 'Title b'])
})

test('an answer asked for while Hide was on its way does not bring the row back', async () => {
  week('a')
  await show()
  let done = (_: Response) => {}
  hiding = () =>
    new Promise<Response>(resolve => {
      done = resolve
    })
  let hidden: Promise<void> = Promise.resolve()
  await act(async () => {
    hidden = row.hide()
  })
  let give = (_: Response) => {}
  answer = () =>
    new Promise(resolve => {
      give = resolve
    })
  await show(false)
  await show()
  await act(async () => {
    done(json({ ok: true }))
    await hidden
  })
  await act(async () => give(json({ week: '2026-12-21', picks: [pick('a')] })))
  assert.deepEqual(titles(), [])
})
