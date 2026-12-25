// "Ask about this": a chat about the open save, beside it. The item view is
// mounted for real against a stand-in server, with its Radix surfaces (dialog,
// menus, tooltips) drawn plainly: they need a browser.
import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import ts from 'typescript'
import { paragraphsOf, transcriptOf } from '@kothai/api/transcript'

const PLAIN: Record<string, string> = {
  '../ui/Dialog': 'export const Dialog = p => globalThis.plain.Dialog(p)',
  '../ui/Menu': 'export const Menu = p => globalThis.plain.Menu(p)',
  '../ui/Tooltip': 'export const Tooltip = p => p.children',
}
registerHooks({
  resolve(specifier, context, next) {
    if (PLAIN[specifier])
      return { url: `data:text/javascript,${encodeURIComponent(PLAIN[specifier])}`, shortCircuit: true }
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

const { document, window: win } = parseHTML('<div id="root"></div>')
const went: string[] = []
Object.assign(globalThis, {
  window: globalThis,
  document,
  addEventListener() {},
  removeEventListener() {},
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  requestAnimationFrame: () => 0,
  cancelAnimationFrame() {},
  location: new URL('https://kothai.example/everything/item/talk'),
  history: {
    pushState: (_: unknown, __: string, to: string) => went.push(to),
    replaceState: (_: unknown, __: string, to: string) => went.push(to),
  },
  IS_REACT_ACT_ENVIRONMENT: true,
})
const scrolled: Element[] = []
;(win.Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = function (this: Element) {
  scrolled.push(this)
}
const { act, createElement: h } = await import('react')
type Item = { key: string; label: string; onSelect: () => void }
Object.assign(globalThis, {
  plain: {
    Dialog: ({ className, children }: { className: string; children: never }) => h('div', { className }, children),
    Menu: ({ trigger, items }: { trigger: never; items: Item[] }) =>
      h(
        'div',
        null,
        trigger,
        ...items.map(i => h('button', { key: i.key, className: 'menu-item', onClick: i.onSelect }, i.label)),
      ),
  },
})
const { createRoot } = await import('react-dom/client')
const { ExpandedView } = await import('../../apps/web/views/Expanded.tsx')
const { ChatRow } = await import('../../apps/web/components/Chats.tsx')

const TEXT = transcriptOf([
  { at: 0, text: 'Welcome back.' },
  { at: 754, text: 'She said sleep is what matters.' },
])
const PASSAGE = {
  id: 4,
  kind: 'body',
  text: '[12:34] She said sleep is what matters.',
  at: paragraphsOf(TEXT)[1].at,
  page: null,
  foundId: null,
}
const card = (id: string) => ({
  id,
  ts: 0,
  type: 'link' as const,
  tags: [],
  pending: false,
  title: id,
  url: `https://show.example/${id}`,
  slides: [],
  createdAt: '',
})
const full: Record<string, object> = {}
let chats: object[] = []
let chat: object = {}
let asked: Record<string, unknown>[] = []
let lists: string[] = []
const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const at = new URL(url, 'https://kothai.example')
  const p = at.pathname.replace('/api/v1', '')
  if (p === '/ask') {
    const body = JSON.parse(String(init?.body))
    asked.push(body)
    const sources = [{ ...card(body.itemId), passages: [{ n: 1, ...PASSAGE, text: '[12:34] She said sleep' }] }]
    return new Response(
      event('sources', { sources }) +
        event('delta', { text: 'She said it matters [1].' }) +
        event('done', { chatId: 'c9' }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  if (p === '/chats') {
    lists.push(at.search)
    return Response.json({ chats, next: null, total: chats.length })
  }
  if (p.startsWith('/chats/')) return Response.json({ chat })
  return Response.json({
    item: {
      ...card(p.split('/')[2]),
      points: [],
      highlights: [],
      ...(at.search === '?passages=1' && { passages: [PASSAGE] }),
      ...full[p.split('/')[2]],
    },
  })
}) as typeof globalThis.fetch

beforeEach(() => {
  chats = []
  asked = []
  lists = []
  went.length = 0
  scrolled.length = 0
  full.talk = {
    text: TEXT,
    textSource: 'transcript',
    audio: { src: 'https://cdn.example/a.mp3', seconds: 900, state: 'done', note: null, costUsd: null },
  }
  full.other = { text: 'An article.', textSource: 'article' }
  full.bare = { text: null, textSource: null }
})

const props = {
  spaces: [],
  onClose() {},
  onDelete() {},
  onUpdate() {},
  onRetag() {},
  onRemoveFind() {},
  onAddTo() {},
  onRemoveFrom() {},
}
async function open(
  id: string,
  check: (page: Element, show: (id: string) => Promise<void>) => Promise<void> | void,
  more = {},
) {
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  const show = (i: string) => act(async () => root.render(h(ExpandedView, { item: card(i), ...props, ...more })))
  await show(id)
  try {
    await check(host, show)
  } finally {
    await act(async () => root.unmount())
  }
}
const button = (page: Element, label: string) =>
  ([...page.querySelectorAll('button')] as HTMLElement[]).find(
    b => (b.getAttribute('aria-label') ?? b.textContent) === label,
  )
const press = async (page: Element, label: string) => {
  const b = button(page, label)
  assert.ok(b, `no ${label} button`)
  await act(async () => b.click())
}
async function say(page: Element, question: string) {
  const box = page.querySelector('.ask-item textarea') as HTMLTextAreaElement
  const key = Object.keys(box).find(k => k.startsWith('__reactProps')) as string
  const on = (box as unknown as Record<string, { onChange(e: object): void }>)[key]
  await act(async () => on.onChange({ target: { value: question } }))
  await press(page, 'Send question')
  await act(async () => new Promise(r => setTimeout(r, 90)))
}
const words = (page: Element, q: string) => [...page.querySelectorAll(q)].map(e => e.textContent)

test('it is offered for a save with text, and not for one without, nor with no model to answer', async () => {
  await open('talk', page => assert.ok(button(page, 'Ask about this')))
  await open('other', page => assert.ok(button(page, 'Ask about this')))
  await open('bare', page => assert.equal(button(page, 'Ask about this'), undefined))
  await open('talk', page => assert.equal(button(page, 'Ask about this'), undefined), { llmOff: true })
})

test('its questions are about this save, and the page stays where it is', async () => {
  await open('talk', async page => {
    await press(page, 'Ask about this')
    await say(page, 'what about sleep?')
    assert.deepEqual(asked[0], { question: 'what about sleep?', image: null, chatId: null, itemId: 'talk' })
    assert.match(words(page, '.ask-item .msg-ai').join(''), /She said it matters/)
    assert.equal(page.querySelectorAll('.ask-item .tile').length, 0, 'the save itself is not a source to show')
    await say(page, 'and coffee?')
    assert.equal(asked[1].chatId, 'c9')
    assert.deepEqual(went, [], 'no address of its own')
    assert.ok(page.querySelector('.transcript'), 'the transcript is still beside it')
  })
})

test('a citation in the answer moves the open page', async () => {
  await open('talk', async page => {
    await press(page, 'Ask about this')
    await say(page, 'what about sleep?')
    await act(async () => (page.querySelector('.ask-item a.cite-ref') as HTMLElement).click())
    assert.match(words(page, '.exp-main mark.cite-mark').join(''), /She said sleep is what matters\./)
    assert.equal((page.querySelector('audio') as HTMLAudioElement).currentTime, 754)
    assert.equal(scrolled.length, 1)
    // Pressed again, after scrolling away, it goes there again.
    await act(async () => (page.querySelector('.ask-item a.cite-ref') as HTMLElement).click())
    assert.equal(scrolled.length, 2)
    assert.deepEqual(went, [])
  })
})

test('past chats about this save are listed there, and open there', async () => {
  chats = [
    {
      id: 'c1',
      title: 'What about sleep?',
      createdAt: '',
      updatedAt: '',
      questions: 1,
      item: { id: 'talk', title: 'talk' },
    },
  ]
  chat = {
    id: 'c1',
    title: 'What about sleep?',
    messages: [
      { role: 'user', text: 'What about sleep?', image: null, createdAt: null },
      { role: 'ai', text: 'It matters.', sources: [], createdAt: null },
    ],
  }
  await open('talk', async page => {
    await press(page, 'Ask about this')
    assert.deepEqual(lists, ['?limit=5&item=talk'])
    assert.deepEqual(words(page, '.ask-item .chat-title'), ['What about sleep?'], 'without saying again which save')
    await act(async () => (page.querySelector('.ask-item .chat-open') as HTMLElement).click())
    assert.match(words(page, '.ask-item .msg-ai').join(''), /It matters\./)
    assert.deepEqual(went, [])
  })
})

test('going to another save leaves the chat behind', async () => {
  await open('talk', async (page, show) => {
    await press(page, 'Ask about this')
    await say(page, 'what about sleep?')
    await show('other')
    assert.equal(page.querySelector('.ask-item'), null)
    assert.equal(page.querySelectorAll('mark.cite-mark').length, 0)
    await press(page, 'Ask about this')
    assert.equal(page.querySelector('.ask-item .msg-ai'), null)
    await say(page, 'and this?')
    assert.deepEqual([asked[1].itemId, asked[1].chatId], ['other', null])
  })
})

test('closing it brings back the tags and the note', async () => {
  await open('talk', async page => {
    await press(page, 'Ask about this')
    assert.equal(page.querySelector('.exp-side-scroll'), null)
    await press(page, 'Close chat')
    assert.ok(page.querySelector('.exp-side-scroll'))
  })
})

test('in the list of every chat, one about a save says which', async () => {
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  const row = (item: object | null) => ({
    id: 'c',
    title: 'What about sleep?',
    createdAt: '',
    updatedAt: '',
    questions: 1,
    item,
  })
  const show = (item: object | null) =>
    act(async () =>
      root.render(h(ChatRow, { chat: row(item) as never, active: false, open() {}, rename() {}, remove() {} })),
    )
  await show({ id: 'talk', title: 'A talk on sleep' })
  assert.deepEqual(words(host, '.chat-about'), ['A talk on sleep'])
  await show(null)
  assert.deepEqual(words(host, '.chat-about'), [])
  await act(async () => root.unmount())
})
