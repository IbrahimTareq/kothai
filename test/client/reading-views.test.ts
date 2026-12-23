// What a saved PDF and a long read show on the stage: the text a PDF was saved
// for, and the key points that lead into it. Both arrive with the item fetched
// whole, so the panels are mounted for real against a stand-in server.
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

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { OwnPanel } = await import('../../apps/web/views/OwnPanel.tsx')
const { ArticlePanel } = await import('../../apps/web/views/ArticlePanel.tsx')

let detail: object = {}
globalThis.fetch = (async () => new Response(JSON.stringify({ item: detail }))) as typeof globalThis.fetch

async function mount(
  Panel: typeof OwnPanel,
  more: object,
  full: object,
  check: (root: Element) => void,
): Promise<void> {
  const item = { id: 'a', ts: 0, type: 'pdf' as const, tags: [], pending: false, title: 'Paper', ...more }
  detail = { ...item, createdAt: '', slides: [], points: [], highlights: [], ...full }
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(createElement(Panel, { item })))
  try {
    check(host)
  } finally {
    await act(async () => root.unmount())
  }
}

const all = (root: Element, q: string) => [...root.querySelectorAll(q)]
const words = (root: Element, q: string) => all(root, q).map(e => e.textContent)
// Where the first match of each selector sits, in the order the page reads.
const order = (root: Element, ...q: string[]) => {
  const every = all(root, '*')
  return q.map(s => every.indexOf(root.querySelector(s) as Element))
}

const paged = 'First page.\n\nStill the first.\fThe second page.'
const pdf = { file: '/files/a.pdf' }

test('a PDF opens to its text, with a marker where each page starts', async () => {
  await mount(OwnPanel, pdf, { text: paged, textSource: 'file' }, root => {
    assert.deepEqual(words(root, '.exp-article-body :is(.meta, p)'), [
      'Page 1',
      'First page.',
      'Still the first.',
      'Page 2',
      'The second page.',
    ])
    // A citation is opened by the offset each piece starts at in the stored text.
    assert.deepEqual(
      all(root, 'span[data-at]').map(e => [Number(e.getAttribute('data-at')), e.textContent]),
      ['First page.', 'Still the first.', 'The second page.'].map(t => [paged.indexOf(t), t]),
    )
  })
})

test('a PDF read before pages were kept has no page markers', async () => {
  await mount(OwnPanel, pdf, { text: 'One.\n\nTwo.', textSource: 'file' }, root => {
    assert.deepEqual(words(root, '.exp-article-body p'), ['One.', 'Two.'])
    assert.equal(all(root, '.meta').length, 0)
  })
})

test('Open PDF stays', async () => {
  await mount(OwnPanel, pdf, { text: paged, textSource: 'file' }, root => {
    const link = root.querySelector('a.exp-article-cta')
    assert.equal(link?.getAttribute('href'), '/files/a.pdf')
    assert.match(link?.textContent ?? '', /Open PDF/)
  })
})

test('a PDF that could not be read says why', async () => {
  await mount(OwnPanel, pdf, { text: null, textSource: null, problem: 'It is locked.' }, root => {
    assert.deepEqual(words(root, '.exp-article-problem'), ['It is locked.'])
    assert.equal(all(root, '.exp-article-body').length, 0)
  })
})

for (const [kind, Panel, more, full] of [
  ['PDF', OwnPanel, pdf, { text: paged, textSource: 'file' }],
  ['article', ArticlePanel, { type: 'link' }, { text: 'The article.', textSource: 'article' }],
] as const) {
  test(`key points sit above the saved text (${kind})`, async () => {
    const points = ['One thing.', 'Another.', 'A third.']
    await mount(Panel, { ...more, summary: 'The gist.' }, { ...full, points }, root => {
      assert.deepEqual(words(root, '.ai-lead > ul.ai-list > li'), points)
      const [lede, list, body] = order(root, '.exp-article-lede', 'ul.ai-list', '.exp-article-body')
      assert.ok(lede >= 0 && lede < list && list < body, root.innerHTML)
    })
  })

  test(`no points, no list (${kind})`, async () => {
    await mount(Panel, more, full, root => assert.equal(all(root, 'ul, ol').length, 0))
  })
}

test('a PDF whose text could not be fetched says so', async () => {
  const fetch = globalThis.fetch
  globalThis.fetch = async () => Promise.reject(new Error('offline'))
  try {
    await mount(OwnPanel, pdf, {}, root => {
      assert.deepEqual(words(root, '.exp-article-problem'), ["Couldn't load the saved copy."])
    })
  } finally {
    globalThis.fetch = fetch
  }
})
