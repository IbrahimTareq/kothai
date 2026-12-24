// A save deleted in the item view from a pile, and what its Undo brings back:
// the pile's hook, its view and the app's own writes, mounted together against
// a stand-in server.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import ts from 'typescript'
import type { ItemSource } from '../../apps/web/data/useItems.ts'
import type { UIItem } from '../../apps/web/types.ts'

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
const events = new EventTarget()
for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const)
  Object.assign(globalThis, { [name]: events[name].bind(events) })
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
  getBoundingClientRect: () => ({ top: 0, height: 600 }),
})
// A wide window with next to no height: most of a pile is far off screen.
Object.defineProperty(element, 'clientWidth', { get: () => 500 })
Object.defineProperty(element, 'clientHeight', { get: () => 10 })

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useDeclutter } = await import('../../apps/web/data/useDeclutter.ts')
const { useItemWrites } = await import('../../apps/web/app/useItemWrites.tsx')
const { DeclutterView } = await import('../../apps/web/views/Declutter.tsx')

const pile = (topic: string | null, ids: string, total = 48) => ({
  topic,
  total,
  items: ids.split(' ').map(id => ({ id, type: 'link', title: `Title ${id}`, tags: [], slides: [], note: '' })),
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const page = document.getElementById('root') as unknown as HTMLElement
let root: ReturnType<typeof createRoot>
let asked: string[]
// What each address answers, in turn; the last of a list goes on answering.
let answers: Record<string, (() => Response | Promise<Response>)[]>
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const [path, query] = input.replace('/api/v1', '').split('?')
  const body = init?.body ? ` ${init.body}` : query === undefined ? '' : ` ${query}`
  asked.push(`${init?.method ?? 'GET'} ${path}${body}`)
  const list = answers[`${init?.method ?? 'GET'} ${path}`]
  assert.ok(list, `nothing answers ${path}`)
  return (list.length > 1 ? list.shift()! : list[0])()
}) as typeof globalThis.fetch

let d: ReturnType<typeof useDeclutter>
let remove: (id: string) => Promise<void>
const Page = () => {
  d = useDeclutter(true)
  const nothing = () => {}
  // The board behind the page, wrapped as App wraps it.
  const board = {
    removeLocal: nothing,
    deleteLanded: nothing,
    refreshCounts: nothing,
    patchLocal: nothing,
    restoreLocal: (item: UIItem) => d.restore(item.id),
  }
  const writes = useItemWrites(board as unknown as ItemSource, { current: null }, 'declutter', null, nothing)
  remove = id =>
    act(async () => {
      const item = d.pile?.items.find(i => i.id === id)
      assert.ok(item, `${id} is not in the pile`)
      d.drop(id)
      writes.remove(item)
    })
  return createElement(
    'div',
    null,
    createElement(DeclutterView, { ...d, onExpand: nothing, onAll: nothing }),
    writes.bar,
  )
}
const show = () => act(async () => root.render(createElement(Page)))
const deals = (...piles: unknown[]) => {
  answers['GET /declutter'] = piles.map(p => () => json({ pile: p }))
}
const decides = (kept: string[], letGo: string[]) => {
  answers['POST /declutter'] = [() => json({ kept, letGo })]
}
// An answer that waits until it is given.
const held = () => {
  let give = (_: Response) => {}
  const wait = new Promise<Response>(resolve => (give = resolve))
  return { answer: () => wait, give: (r: Response) => act(async () => give(r)) }
}
const broken = () => json({ error: 'disk full', code: 'internal' }, 500)
const ids = () => d.pile?.items.map(i => i.id).join(' ') ?? null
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
// The bar's Undo, for the one deleted save, not the pile's own.
const undoDelete = () =>
  act(async () => (page.querySelector('.undo-bar button') as unknown as HTMLElement | null)?.click())
const undoPile = () =>
  act(async () => (page.querySelector('.pile-done button') as unknown as HTMLElement | null)?.click())
const marked = () => page.querySelectorAll('[aria-pressed="true"]').length

beforeEach(() => {
  asked = []
  focused = null
  answers = { 'POST /declutter/undo': [() => json({ ok: true })] }
  for (const id of 'abc') answers[`DELETE /items/${id}`] = [() => json({ ok: true })]
  root = createRoot(page)
})
afterEach(() => act(async () => root.unmount()))

// Its Undo brought it back on the board only: here the card stayed gone.
test('undoing a delete brings the card back to its place, with its mark', async () => {
  deals(pile('Food', 'a b c'))
  await show()
  await press('Keep Title b')
  await remove('b')
  assert.equal(ids(), 'a c')
  assert.equal(marked(), 0)
  await undoDelete()
  assert.equal(ids(), 'a b c')
  assert.deepEqual([...d.kept], ['b'])
  assert.ok(button('Keep 1, let go of 2'))
  assert.match(page.textContent ?? '', /3 of 48 old saves/)
})

test('a delete the server refuses brings the card back too', async () => {
  deals(pile('Food', 'a b c'))
  answers['DELETE /items/b'] = [broken]
  await show()
  await remove('b')
  await act(async () => window.dispatchEvent(new Event('pagehide'))) // which sends it at once
  assert.ok(asked.includes('DELETE /items/b'))
  assert.equal(ids(), 'a b c')
})

test('undoing the delete of the last card puts it back, in place of the pile that came after', async () => {
  deals(pile('Food', 'a b'), pile('Travel', 'x y'))
  await show()
  await press('Keep Title a')
  await remove('b')
  await remove('a')
  assert.equal(ids(), 'x y')
  await press('Keep Title x')
  await undoDelete()
  assert.equal(d.pile?.topic, 'Food')
  assert.equal(ids(), 'a')
  assert.deepEqual([...d.kept], ['a'])
  assert.match(page.textContent ?? '', /1 of 47 old saves/)
})

test('nor does the page go on saying that nothing is left', async () => {
  deals(pile('Food', 'a', 1), null)
  await show()
  await remove('a')
  assert.match(page.textContent ?? '', /Nothing old left to sort/)
  await undoDelete()
  assert.equal(ids(), 'a')
  assert.doesNotMatch(page.textContent ?? '', /Nothing old left/)
})

test('an undo before the next pile lands keeps that pile from replacing the card', async () => {
  deals(pile('Food', 'a'))
  await show()
  const next = held()
  answers['GET /declutter'] = [next.answer]
  await remove('a')
  await undoDelete()
  await next.give(json({ pile: pile('Travel', 'x') }))
  assert.equal(ids(), 'a')
})

test('a delete undone after the rest of its pile was decided leaves that one card to decide', async () => {
  deals(pile('Food', 'a b c'), pile('Travel', 'x'))
  await show()
  await remove('b')
  const answer = held()
  answers['POST /declutter'] = [answer.answer]
  await press('Let go of all 2')
  await undoDelete()
  await answer.give(json({ kept: [], letGo: ['a', 'c'] }))
  assert.equal(ids(), 'b')
  await undoPile()
  assert.equal(ids(), 'a b c')
})

test('the button counts no mark of a card deleted while the decision was on its way', async () => {
  deals(pile('Food', 'a b c'), pile('Travel', 'x'))
  await show()
  await press('Keep Title b')
  const answer = held()
  answers['POST /declutter'] = [answer.answer]
  await press('Keep 1, let go of 2')
  await remove('b')
  await answer.give(json({ kept: ['b'], letGo: ['a', 'c'] }))
  await undoPile()
  assert.equal(ids(), 'a c')
  assert.ok(button('Let go of all 2'))
})

test('an undo that fails while the next pile loads still says so', async () => {
  deals(pile('Food', 'a b'))
  decides([], ['a', 'b'])
  await show()
  const next = held()
  answers['GET /declutter'] = [next.answer]
  answers['POST /declutter/undo'] = [broken]
  await press('Let go of all 2')
  await undoPile()
  assert.equal(page.querySelector('[role="alert"]')?.textContent, 'disk full')
  assert.equal(asked.filter(a => a.startsWith('GET')).length, 2)
  await next.give(json({ pile: pile('Travel', 'x') }))
  assert.equal(ids(), 'x')
  assert.equal(page.querySelector('[role="alert"]')?.textContent, 'disk full')
})

// Only the cards near the screen were in the page, and the button let go of
// all twenty: a screen reader was never told of the rest.
test('every card of the pile is in the page, however short the window', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `n${i}`)
  deals(pile('Food', twenty.join(' ')))
  await show()
  assert.deepEqual(
    names().filter(n => n?.startsWith('Keep ')),
    twenty.map(id => `Keep Title ${id}`),
  )
})

test('the app wires an undone delete to the pile', () => {
  const app = readFileSync(new URL('../../apps/web/app/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /restoreLocal: item => \{\s*notes\.restoreLocal\(item\)\s*declutter\.restore\(item\.id\)/)
})
