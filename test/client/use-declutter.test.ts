// Declutter, mounted for real against a stand-in server: what a decision, its
// Undo, a failure and a late answer send, and what they leave on screen.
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

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useDeclutter } = await import('../../apps/web/data/useDeclutter.ts')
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
const Page = ({ active }: { active: boolean }) => {
  d = useDeclutter(active)
  return active ? createElement(DeclutterView, { ...d, onExpand: () => {}, onAll: () => {} }) : null
}
const show = (active = true) => act(async () => root.render(createElement(Page, { active })))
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
const sent = (keep: string[], letGo: string[]) => JSON.stringify({ keep, letGo })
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
const said = () => page.querySelector('[role="status"] span')?.textContent ?? ''

beforeEach(() => {
  asked = []
  focused = null
  answers = { 'POST /declutter/undo': [() => json({ ok: true })] }
  root = createRoot(page)
})
afterEach(() => act(async () => root.unmount()))

test('deciding sends the marked as keep and the rest as let go, then loads the next topic', async () => {
  deals(pile('Food', 'a b c'), pile('Travel', 'x y'))
  decides(['b'], ['a', 'c'])
  await show()
  await press('Keep Title b')
  assert.equal(button('Keep Title b').getAttribute('aria-pressed'), 'true')
  await press('Keep 1, let go of 2')
  assert.deepEqual(asked, ['GET /declutter', `POST /declutter ${sent(['b'], ['a', 'c'])}`, 'GET /declutter after=Food'])
  assert.equal(ids(), 'x y')
  assert.equal(d.kept.size, 0)
  assert.equal(said(), 'Let go of 2')
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'Travel', 'focus is at the top of the new pile')
})

test('another topic sends nothing but the next request, and clears the marks', async () => {
  deals(pile(null, 'a b'), pile('Travel', 'x'))
  await show()
  assert.equal(page.querySelector('h1')?.textContent, 'Odds and ends')
  await press('Keep Title a')
  await press('Another topic')
  assert.deepEqual(asked, ['GET /declutter', 'GET /declutter after='])
  assert.equal(ids(), 'x')
  assert.equal(d.kept.size, 0)
  assert.equal(document.activeElement?.textContent, 'Another topic', 'pressing it again needs no way back')
})

test('undo sends back the ids that were answered, and shows that pile again with its marks', async () => {
  deals(pile('Food', 'a b c'), pile('Travel', 'x'))
  decides(['b'], ['a']) // c had gained a note since
  await show()
  await press('Keep Title b')
  await press('Keep 1, let go of 2')
  assert.equal(said(), 'Let go of 1')
  await press('Undo')
  assert.equal(asked[asked.length - 1], `POST /declutter/undo ${sent(['b'], ['a'])}`)
  assert.equal(ids(), 'a b c')
  assert.deepEqual([...d.kept], ['b'])
  assert.equal(d.done, null)
  assert.equal(said(), '')
})

test('nothing else is accepted until a decision is answered', async () => {
  deals(pile('Food', 'a b'), pile('Travel', 'x y'), pile('Music', 'z'))
  decides([], ['a', 'b'])
  await show()
  await press('Let go of all 2')
  const second = held()
  answers['POST /declutter'] = [second.answer]
  await press('Let go of all 2')
  const before = asked.length
  assert.equal(button('Let go of all 2').getAttribute('aria-disabled'), 'true')
  for (const name of ['Let go of all 2', 'Another topic', 'Keep Title x', 'Undo']) await press(name)
  assert.equal(asked.length, before)
  assert.equal(d.kept.size, 0)
  assert.deepEqual(d.done?.letGo, ['a', 'b'], 'the pile before it can still be undone if this one fails')
  await second.give(json({ kept: [], letGo: ['x', 'y'] }))
  assert.deepEqual(d.done?.letGo, ['x', 'y'])
  assert.equal(ids(), 'z')
})

test('a failed decision keeps the pile and its marks, says why, and the same button tries again', async () => {
  deals(pile('Food', 'a b'), null)
  answers['POST /declutter'] = [broken, () => json({ kept: ['a'], letGo: ['b'] })]
  await show()
  await press('Keep Title a')
  await press('Keep 1, let go of 1')
  assert.equal(page.querySelector('[role="alert"]')?.textContent, 'disk full')
  assert.equal(ids(), 'a b')
  assert.deepEqual([...d.kept], ['a'])
  assert.equal(document.activeElement?.textContent, 'Keep 1, let go of 1')
  await press('Keep 1, let go of 1')
  assert.equal(page.querySelector('[role="alert"]'), null)
  assert.match(page.textContent ?? '', /Nothing old left to sort/)
})

test('a server that cannot be reached is said in words', async () => {
  deals(pile('Food', 'a b'))
  await show()
  answers['GET /declutter'] = [() => Promise.reject(new TypeError('Failed to fetch'))]
  await press('Another topic')
  assert.match(d.error ?? '', /reach the server/)
})

// "Could not reach the server" implied that nothing had happened, over a pile
// that may have been in the trash.
test('a decision whose answer is lost is said to be one that may have gone through', async () => {
  deals(pile('Food', 'a b'), null)
  answers['POST /declutter'] = [
    () => Promise.reject(new TypeError('Failed to fetch')),
    () => json({ kept: [], letGo: ['a', 'b'] }),
  ]
  await show()
  await press('Let go of all 2')
  assert.equal(
    page.querySelector('[role="alert"]')?.textContent,
    'This may have gone through. Press again to make sure, or look in Settings, under Trash.',
  )
  assert.equal(ids(), 'a b')
  await press('Let go of all 2')
  assert.equal(said(), 'Let go of 2')
})

test('when only the next pile fails, the decision stands with its Undo, and loading can be tried again', async () => {
  deals(pile('Food', 'a b'))
  decides([], ['a', 'b'])
  await show()
  answers['GET /declutter'] = [broken, () => json({ pile: pile('Travel', 'x') })]
  await press('Let go of all 2')
  assert.equal(said(), 'Let go of 2')
  assert.ok(button('Undo'))
  assert.doesNotMatch(page.textContent ?? '', /Nothing old left/)
  await press('Try again')
  assert.equal(asked[asked.length - 1], 'GET /declutter after=Food')
  assert.equal(ids(), 'x')
  assert.equal(said(), 'Let go of 2')
})

test('another topic that fails leaves the pile and its marks', async () => {
  deals(pile('Food', 'a b'))
  await show()
  await press('Keep Title a')
  answers['GET /declutter'] = [broken]
  await press('Another topic')
  assert.equal(ids(), 'a b')
  assert.deepEqual([...d.kept], ['a'])
  assert.equal(d.error, 'disk full')
})

test('an undo that fails says so, and can be pressed again', async () => {
  deals(pile('Food', 'a b'), null)
  decides([], ['a', 'b'])
  answers['POST /declutter/undo'] = [broken, () => json({ ok: true })]
  await show()
  await press('Let go of all 2')
  await press('Undo')
  assert.equal(page.querySelector('[role="alert"]')?.textContent, 'disk full')
  assert.match(page.textContent ?? '', /Nothing old left to sort/)
  await press('Undo')
  assert.equal(ids(), 'a b')
})

test('done lasts through another topic, and goes when the page is left', async () => {
  deals(pile('Food', 'a'), pile('Travel', 'x'), pile('Music', 'z'))
  decides([], ['a'])
  await show()
  await press('Let go of 1')
  await press('Another topic')
  assert.equal(said(), 'Let go of 1')
  await show(false)
  assert.equal(d.done, null)
  assert.equal(d.pile, null)
})

test('a decision answered after the page is left changes nothing on the next visit', async () => {
  deals(pile('Food', 'a b'), pile('Travel', 'x'))
  const late = held()
  answers['POST /declutter'] = [late.answer]
  await show()
  await press('Let go of all 2')
  await show(false)
  await show()
  await late.give(json({ kept: [], letGo: ['a', 'b'] }))
  assert.equal(d.done, null)
  assert.equal(ids(), 'x')
  assert.equal(d.busy, false)
})

test('an older answer never replaces a newer pile', async () => {
  deals(pile('Food', 'a'))
  await show()
  const [first, second] = [held(), held()]
  answers['GET /declutter'] = [first.answer, second.answer]
  await press('Another topic')
  await press('Another topic')
  await second.give(json({ pile: pile('Travel', 'x') }))
  await first.give(json({ pile: pile('Music', 'z') }))
  assert.equal(ids(), 'x')
})

// Sent as a keep after it was deleted, it would come back from the trash.
test('a save deleted from the item view leaves the pile and its marks', async () => {
  deals(pile('Food', 'a b c'), null)
  decides([], ['a', 'c'])
  await show()
  await press('Keep Title b')
  await act(async () => d.drop('b'))
  assert.match(page.textContent ?? '', /2 of 47 old saves/)
  await press('Let go of all 2')
  assert.equal(asked[1], `POST /declutter ${sent([], ['a', 'c'])}`)
})

// The delete waits out its own Undo before it is sent, so the server still
// deals the save meanwhile.
test('deleting the last card loads the next pile, without the deleted one', async () => {
  deals(pile('Food', 'a'), pile('Travel', 'a x', 2))
  await show()
  await act(async () => d.drop('a'))
  assert.equal(asked[asked.length - 1], 'GET /declutter after=Food')
  assert.equal(ids(), 'x')
  assert.match(page.textContent ?? '', /1 old save(?!s)/)
})

test('when the deleted save is all there is, nothing is left, and it asks no more', async () => {
  deals(pile('Food', 'a'))
  await show()
  await act(async () => d.drop('a'))
  assert.equal(asked.length, 3)
  assert.match(page.textContent ?? '', /Nothing old left to sort/)
})

// The note written in the item view was missing when the card was opened again,
// and the next edit would have saved over it.
test('an edit made in the item view is on the card the pile opens next', async () => {
  deals(pile('Food', 'a b'))
  await show()
  await act(async () => d.patch('a', { note: 'for Sunday' }))
  assert.equal(d.pile?.items[0].note, 'for Sunday')
})

test('the words fit the numbers', async () => {
  deals(pile('Food', 'a b', 2), pile('Travel', 'x', 1), null)
  decides(['a', 'b'], [])
  await show()
  assert.match(page.textContent ?? '', /2 old saves/)
  assert.ok(button('Let go of all 2'))
  assert.ok(button('Open Title a'))
  await press('Keep Title a')
  await press('Keep Title b')
  await press('Keep all 2')
  assert.equal(said(), 'Kept 2')
  await press('Keep Title x')
  assert.ok(button('Keep 1'))
  decides([], [])
  await press('Keep 1')
  assert.equal(said(), 'Nothing let go')
  assert.ok(!names().includes('Undo'), 'there is nothing to undo')
})

// Asked of the source, as nothing here mounts the whole app: what it must do
// around an open item, in whatever view it was opened from.
test('the app records each opening once, and takes a deleted item out of the pile first', () => {
  const app = readFileSync(new URL('../../apps/web/app/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /API\.markOpened\(expanded\.id\)\.catch\(\(\) => \{\}\)\s*\}, \[expanded\?\.id\]\)/)
  assert.match(app, /declutter\.drop\(item\.id\)\s*deleteItem\(item\)/)
})
