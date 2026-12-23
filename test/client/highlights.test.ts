// Highlighting what you read: a selection in the saved text becomes offsets
// into the stored text, a stored highlight is drawn where its words are, and
// the sidebar lists them and takes you to each. The panels are mounted for
// real against a stand-in server, as reading-views.test.ts does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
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

const { document, window: win } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ArticlePanel } = await import('../../apps/web/views/ArticlePanel.tsx')
const { OwnPanel } = await import('../../apps/web/views/OwnPanel.tsx')
const { Highlights, HighlightsSection } = await import('../../apps/web/components/Highlights.tsx')
const { rangeFrom } = await import('../../apps/web/util/selection.ts')

type Hl = { id: string; quote: string; start: number | null; end: number | null; page: number | null }

let detail: Record<string, unknown> = {}
const calls: { method: string; url: string; body?: string }[] = []
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  calls.push({ method: init?.method ?? 'GET', url: String(url), body: init?.body as string | undefined })
  return new Response(JSON.stringify({ item: detail }))
}) as typeof globalThis.fetch

// The words of the stored Markdown: a link whose words are escaped has no one
// offset (markdown.ts), so it is drawn but carries none.
const md = 'Intro **bold words** and a [plain link](https://a.example) then [a \\[1\\]](https://b.example) end.'

async function mount(
  view: ReturnType<typeof createElement>,
  item: object,
  full: object,
  check: (root: Element) => void | Promise<void>,
): Promise<void> {
  detail = { createdAt: '', slides: [], points: [], highlights: [], ...item, ...full }
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(view))
  try {
    await check(host)
  } finally {
    await act(async () => root.unmount())
  }
}

const article = { id: 'a', ts: 0, type: 'link' as const, tags: [], pending: false, title: 'The headline' }
const articleFull = { text: md, textSource: 'article' }
const mountArticle = (full: object, check: (root: Element) => void | Promise<void>) =>
  mount(createElement(ArticlePanel, { item: article }), article, { ...articleFull, ...full }, check)

// The text node holding `words` inside `scope`.
function textNode(scope: Element, words: string): Node {
  const el = [scope, ...scope.querySelectorAll('*')].find(e =>
    [...e.childNodes].some(n => n.nodeType === 3 && n.textContent?.includes(words)),
  )
  const node = el && [...el.childNodes].find(n => n.nodeType === 3 && n.textContent?.includes(words))
  assert.ok(node, `no text node holds "${words}"`)
  return node
}
const body = (root: Element) => root.querySelector('.exp-article-body') as Element

test('a selection inside the saved text gives its stored range', async () => {
  await mountArticle({}, root => {
    const b = body(root)
    const from = textNode(b, 'bold words')
    const to = textNode(b, 'plain link')
    assert.deepEqual(rangeFrom(b, from, 5, to, 5), { start: md.indexOf('words'), end: md.indexOf(' link') })
    // Backwards, as a drag from right to left gives it: the same range.
    assert.deepEqual(rangeFrom(b, to, 5, from, 5), { start: md.indexOf('words'), end: md.indexOf(' link') })
    // Ending inside words that have no offset ends at the last word that has one.
    const loose = textNode(b, 'a [1]')
    assert.deepEqual(rangeFrom(b, from, 0, loose, 2), { start: md.indexOf('bold'), end: md.indexOf('[a \\[') })
    // And starting inside them starts at the next.
    assert.deepEqual(rangeFrom(b, loose, 1, textNode(b, 'end.'), 3), {
      start: md.indexOf(' end.'),
      end: md.indexOf(' end.') + 3,
    })
    // Nothing selected, nothing to keep.
    assert.equal(rangeFrom(b, from, 3, from, 3), null)
  })
})

test('a selection outside the saved text gives no range', async () => {
  await mountArticle({}, root => {
    const b = body(root)
    const headline = textNode(root.querySelector('.exp-article-title') as Element, 'The headline')
    assert.equal(rangeFrom(b, headline, 2, textNode(b, 'bold words'), 4), null)
    assert.equal(rangeFrom(b, textNode(b, 'bold words'), 4, headline, 2), null)
  })
})

const at = (s: string, words: string): Hl => ({
  id: words,
  quote: words,
  start: s.indexOf(words),
  end: s.indexOf(words) + words.length,
  page: null,
})

test('marked words render inside a mark', async () => {
  const across = {
    id: 'across',
    quote: 'words and a plain',
    start: md.indexOf('words'),
    end: md.indexOf(' link'),
    page: null,
  }
  await mountArticle({ highlights: [across] }, root => {
    const marks = [...body(root).querySelectorAll('mark.hl')]
    // Across the bold and into the link: one mark per piece, all the one highlight.
    assert.deepEqual(
      marks.map(m => m.textContent),
      ['words', ' and a ', 'plain'],
    )
    assert.ok(marks.every(m => m.getAttribute('data-id') === 'across'))
    assert.equal(marks[0].parentElement?.tagName, 'STRONG')
    // Every piece is where a citation can find it.
    assert.equal(Number(marks[1].getAttribute('data-at')), md.indexOf(' and a '))
  })
  const pdf = { ...article, type: 'pdf' as const, file: '/files/a.pdf' }
  const paged = 'One page.\fThe second page.'
  await mount(
    createElement(OwnPanel, { item: pdf }),
    pdf,
    { text: paged, textSource: 'file', highlights: [at(paged, 'second')] },
    root => {
      assert.deepEqual(
        [...root.querySelectorAll('mark.hl')].map(m => m.textContent),
        ['second'],
      )
    },
  )
})

test('the sidebar lists highlights in text order, unanchored last', async () => {
  const list: Hl[] = [
    at(md, 'Intro'),
    at(md, 'end.'),
    { id: 'gone', quote: 'words since edited away', start: null, end: null, page: null },
  ]
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(createElement(Highlights, { highlights: list, onJump: () => {} })))
  try {
    assert.match(host.querySelector('.exp-sec-h')?.textContent ?? '', /Highlights/)
    assert.equal(host.querySelector('.exp-sec-h .meta')?.textContent, '3')
    const rows = [...host.querySelectorAll('.exp-hl')]
    assert.deepEqual(
      rows.map(r => r.querySelector('.exp-hl-quote')?.textContent),
      ['Intro', 'end.', 'words since edited away'],
    )
    assert.match(rows[2].textContent ?? '', /No longer in the saved copy/)
    // Nowhere to go for one no longer in the text.
    assert.equal(rows[2].tagName, 'DIV')
    await act(async () => root.render(createElement(Highlights, { highlights: [], onJump: () => {} })))
    assert.equal(host.querySelector('.exp-sec'), null)
  } finally {
    await act(async () => root.unmount())
  }
})

test('clicking a quote scrolls its mark into view', async () => {
  const scrolled: Element[] = []
  const proto = win.Element.prototype as unknown as { scrollIntoView?: unknown }
  proto.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  const target = at(md, 'plain link')
  const view = createElement(
    'div',
    { className: 'exp-shell' },
    createElement('div', { className: 'exp-main' }, createElement(ArticlePanel, { item: article })),
    createElement(HighlightsSection, { id: article.id }),
  )
  try {
    await mount(view, article, { ...articleFull, highlights: [at(md, 'Intro'), target] }, async root => {
      const quote = [...root.querySelectorAll('button.exp-hl')].find(b => b.textContent?.includes('plain link'))
      assert.ok(quote, root.innerHTML)
      await act(async () => (quote as HTMLElement).click())
      assert.equal(scrolled.length, 1)
      assert.equal(scrolled[0].getAttribute('data-id'), target.id)
    })
  } finally {
    delete proto.scrollIntoView
  }
})

// What making and removing one sends, and that each answer is drawn: the
// selection is read from the document, so it is stood in for here, as is what
// Radix's popover reads of the page that linkedom does not have.
// The selection is read from the document, so it is stood in for here, as is
// what Radix's popover reads of the page that linkedom does not have.
type Sel = { node: Node | null; from: number; to: number }
async function selecting(run: (sel: Sel) => Promise<void>): Promise<void> {
  const sel = { node: null as Node | null, from: 0, to: 0 }
  const box = () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10, x: 0, y: 0 })
  const stand = {
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    CustomEvent: win.CustomEvent,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  }
  const g = globalThis as Record<string, unknown>
  const was = Object.fromEntries(Object.keys(stand).map(k => [k, g[k]]))
  Object.assign(globalThis, stand)
  Object.assign(document, {
    getSelection: () => ({
      isCollapsed: !sel.node,
      anchorNode: sel.node,
      anchorOffset: sel.from,
      focusNode: sel.node,
      focusOffset: sel.to,
      getRangeAt: () => ({ getBoundingClientRect: box }),
      removeAllRanges: () => {
        sel.node = null
      },
    }),
  })
  try {
    await run(sel)
  } finally {
    // Radix dispatches its unmount events a task later, on this DOM's events.
    await new Promise(r => setTimeout(r, 0))
    Reflect.deleteProperty(document, 'getSelection')
    Object.assign(globalThis, was)
  }
}
const button = (words: string) => [...document.querySelectorAll('button')].find(b => b.textContent === words)
const pillName = () => document.querySelector('.pop')?.getAttribute('aria-label')

test('highlighting a selection saves its range and draws it; clicking it offers Remove', async () => {
  const sent = () => calls.map(c => [c.method, c.url, c.body && JSON.parse(c.body)])
  await selecting(async sel => {
    await mountArticle({}, async root => {
      sel.node = textNode(body(root), 'bold words')
      sel.from = 0
      sel.to = 4
      await act(async () => document.dispatchEvent(new win.Event('mouseup')))
      const pill = button('Highlight')
      assert.ok(pill, document.documentElement.outerHTML)
      assert.equal(pillName(), 'Highlight')
      detail = { ...detail, highlights: [{ ...at(md, 'bold'), id: 'h1' }] }
      calls.length = 0
      await act(async () => (pill as HTMLElement).click())
      assert.deepEqual(sent(), [
        ['POST', '/api/v1/items/a/highlights', { start: md.indexOf('bold'), end: md.indexOf(' words') }],
      ])
      const mark = body(root).querySelector('mark.hl') as HTMLElement
      assert.equal(mark?.textContent, 'bold')
      assert.equal(button('Highlight'), undefined)

      await act(async () => mark.click())
      const remove = button('Remove')
      assert.ok(remove)
      assert.equal(pillName(), 'Remove')
      detail = { ...detail, highlights: [] }
      calls.length = 0
      await act(async () => (remove as HTMLElement).click())
      assert.deepEqual(sent(), [['DELETE', '/api/v1/items/a/highlights/h1', undefined]])
      assert.equal(body(root).querySelector('mark.hl'), null)

      // A refusal is said in the pill, not dropped.
      sel.node = textNode(body(root), 'bold words')
      await act(async () => document.dispatchEvent(new win.Event('mouseup')))
      const fetch = globalThis.fetch
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: 'Too many.', code: 'too_many_highlights' }), { status: 400 })
      try {
        await act(async () => (button('Highlight') as HTMLElement).click())
      } finally {
        globalThis.fetch = fetch
      }
      assert.equal(
        document.querySelector('.hl-pill-problem')?.textContent,
        'That is as many highlights as one save can hold.',
      )
    })
  })
})

test('an answer that lands after a swipe leaves the next item alone', async () => {
  const next = { ...article, id: 'b' }
  const kept = { ...at(md, 'Intro'), id: 'kept' }
  const view = (item: typeof article) =>
    createElement('div', null, createElement(ArticlePanel, { item }), createElement(HighlightsSection, { id: item.id }))
  const real = globalThis.fetch
  await selecting(async sel => {
    // Before the next item's text has arrived, and after.
    for (const early of [true, false]) {
      let answer = (_: Response) => {}
      let load = () => {}
      const loaded = new Promise<void>(r => {
        load = r
      })
      detail = { createdAt: '', slides: [], points: [], highlights: [], ...article, ...articleFull }
      globalThis.fetch = async (url, init) => {
        if (init?.method === 'POST') return new Promise<Response>(r => (answer = r))
        const item = String(url).includes('/items/b') ? { ...detail, id: 'b', highlights: [kept] } : detail
        if (String(url).includes('/items/b')) await loaded
        return new Response(JSON.stringify({ item }))
      }
      const host = document.getElementById('root') as unknown as Element
      const root = createRoot(host)
      try {
        await act(async () => root.render(view(article)))
        sel.node = textNode(body(host), 'bold words')
        sel.from = 0
        sel.to = 4
        await act(async () => document.dispatchEvent(new win.Event('mouseup')))
        await act(async () => (button('Highlight') as HTMLElement).click())
        sel.node = null
        await act(async () => root.render(view(next)))
        const reply = async () =>
          act(async () => answer(new Response(JSON.stringify({ item: { ...detail, highlights: [at(md, 'bold')] } }))))
        if (early) await reply()
        await act(async () => load())
        if (!early) await reply()
        assert.deepEqual(
          [...body(host).querySelectorAll('mark.hl')].map(m => m.textContent),
          ['Intro'],
          `early: ${early}`,
        )
        assert.equal(host.querySelector('.exp-hl-quote')?.textContent, 'Intro', `early: ${early}`)
      } finally {
        globalThis.fetch = real
        await act(async () => root.unmount())
      }
    }
  })
})

test('the sidebar lists an article’s quote as it reads, not as Markdown', async () => {
  const text = 'Read [the words](https://b.example) \\(see below\\).'
  const quote = text.slice(text.indexOf('['), -1)
  const view = createElement(
    'div',
    null,
    createElement(ArticlePanel, { item: article }),
    createElement(HighlightsSection, { id: article.id }),
  )
  const highlights = [{ id: 'q', quote, start: text.indexOf('['), end: text.length - 1, page: null }]
  await mount(view, article, { text, textSource: 'article', highlights }, root => {
    assert.equal(root.querySelector('.exp-hl-quote')?.textContent, 'the words (see below)')
  })
})

// A raw slice that starts on a link's first word: as Markdown it listed the
// link's address ("the words](https://b.example/x) and more").
test('the sidebar lists a highlight off a link’s edge without its address', async () => {
  const text = 'See [the words](https://b.example/x) and more'
  const start = text.indexOf('the')
  const view = createElement(
    'div',
    null,
    createElement(ArticlePanel, { item: article }),
    createElement(HighlightsSection, { id: article.id }),
  )
  const highlights = [{ id: 'e', quote: text.slice(start), start, end: text.length, page: null }]
  await mount(view, article, { text, textSource: 'article', highlights }, root => {
    assert.equal(root.querySelector('.exp-hl-quote')?.textContent, 'the words and more')
  })
})
