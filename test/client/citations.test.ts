// A citation in an answer opens the passage it came from (spec decision 2): its
// number names the passage, and the item view finds that passage among the
// item's own and marks it where it is drawn, or in the sidebar where it is not.
// Mounted for real against a stand-in server, as highlights.test.ts does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import ts from 'typescript'
import type { SourcePassage } from '@kothai/api'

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
const { AiAnswer } = await import('../../apps/web/components/Answer.tsx')
const { CitedPassage } = await import('../../apps/web/components/Cited.tsx')
const { ArticlePanel } = await import('../../apps/web/views/ArticlePanel.tsx')
const { OwnPanel } = await import('../../apps/web/views/OwnPanel.tsx')

let detail: Record<string, unknown> = {}
globalThis.fetch = (async () => new Response(JSON.stringify({ item: detail }))) as typeof globalThis.fetch

const scrolled: Element[] = []
const how: (ScrollIntoViewOptions | undefined)[] = []
;(win.Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = function (
  this: Element,
  options?: ScrollIntoViewOptions,
) {
  scrolled.push(this)
  how.push(options)
}

async function mount(view: ReturnType<typeof createElement>, check: (root: Element) => void | Promise<void>) {
  scrolled.length = 0
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(view))
  try {
    await check(host)
  } finally {
    await act(async () => root.unmount())
  }
}

const passage = (id: number, kind: string, text: string, at: number | null = null, page: number | null = null) => ({
  id,
  kind,
  text,
  at,
  page,
  foundId: null,
})

const card = { createdAt: '', slides: [], tags: [], pending: false }
const source = (id: string, passages?: SourcePassage[]) => ({
  id,
  ts: 0,
  type: 'link' as const,
  title: id,
  ...card,
  passages,
})

test("a citation's number opens its own passage", async () => {
  const first = source('first', [{ n: 1, ...passage(11, 'card', 'First') }])
  const second = source('second', [
    { n: 2, ...passage(21, 'note', 'A note') },
    { n: 3, ...passage(23, 'body', 'The body', 40) },
  ])
  // Seen only by its title: on the list of sources, cited by no number.
  const titled = source('titled', [])
  const jumps: [string, number | null][] = []
  const m = { role: 'ai' as const, lead: 'It says so [3], and so [1].', cited: [first, second, titled] }
  await mount(
    createElement(AiAnswer, { m, jumpTo: (item: { id: string }, p: number | null) => jumps.push([item.id, p]) }),
    async root => {
      const refs = [...root.querySelectorAll('.ai-lead a.cite-ref')] as HTMLAnchorElement[]
      assert.deepEqual(
        refs.map(a => [a.textContent, a.getAttribute('href')]),
        [
          ['3', '/item/second?passage=23'],
          ['1', '/item/first?passage=11'],
        ],
      )
      await act(async () => refs[0].click())
      assert.deepEqual(jumps, [['second', 23]])
      // The tile is the item: it opens at the top.
      const tiles = [...root.querySelectorAll('.preview-list a.tile')] as HTMLAnchorElement[]
      assert.equal(tiles.length, 2)
      await act(async () => tiles[0].click())
      assert.deepEqual(jumps[jumps.length - 1], ['first', null])
    },
  )
})

// An answer from before passages were cited numbered its items.
test("an old answer's number opens its nth item at the top", async () => {
  const jumps: [string, number | null][] = []
  const m = { role: 'ai' as const, lead: 'Both [2].', cited: [source('a'), source('b')] }
  await mount(
    createElement(AiAnswer, { m, jumpTo: (item: { id: string }, p: number | null) => jumps.push([item.id, p]) }),
    async root => {
      const ref = root.querySelector('a.cite-ref') as HTMLAnchorElement
      assert.equal(ref.getAttribute('href'), '/item/b')
      await act(async () => ref.click())
      assert.deepEqual(jumps, [['b', null]])
    },
  )
})

// Two blocks, the first with a link longer in the Markdown than in its words.
const md = 'First with [a link](https://a.example/very/long/address) here.\n\nThe second block.'
const article = { id: 'a', ts: 0, type: 'link' as const, tags: [], pending: false, title: 'The headline' }
const articleFull = (passages: object[]) => ({
  ...card,
  ...article,
  highlights: [],
  points: [],
  text: md,
  textSource: 'article',
  passages,
})
const cited = (root: Element) => [...root.querySelectorAll('.exp-article-body mark.cite-mark')].map(m => m.textContent)

test('a cited passage of an article is marked where it is, and scrolled to', async () => {
  detail = articleFull([
    passage(1, 'body', 'First with a link here.', 0),
    passage(2, 'body', 'The second block.', md.indexOf('The second')),
  ])
  await mount(createElement(ArticlePanel, { item: article, passage: 1 }), root => {
    assert.deepEqual(cited(root), ['First with ', 'a link', ' here.'])
    assert.equal(scrolled.length, 1)
    assert.equal(scrolled[0].getAttribute('data-at'), '0')
    // At once: a picture loading above during a smooth scroll left the
    // passage at the screen's bottom edge (seen live, 2026-12-24).
    assert.equal(how[how.length - 1]?.behavior, 'instant')
  })
  await mount(createElement(ArticlePanel, { item: article, passage: 2 }), root => {
    assert.deepEqual(cited(root), ['The second block.'])
    assert.equal(scrolled[0].getAttribute('data-at'), String(md.indexOf('The second')))
  })
})

test('a passage that no longer exists opens the item at the top', async () => {
  detail = articleFull([passage(1, 'body', 'First with a link here.', 0)])
  await mount(createElement(ArticlePanel, { item: article, passage: 99 }), root => {
    assert.ok(root.querySelector('.exp-article-body'), 'the saved text is drawn')
    assert.deepEqual(cited(root), [])
    assert.equal(scrolled.length, 0)
  })
  await mount(createElement(CitedPassage, { item: article, passage: 99, inText: true }), root => {
    assert.equal(root.querySelector('.exp-sec'), null)
  })
})

test('a cited passage of a PDF is marked on its page', async () => {
  const text = 'One page.\fThe second page, its words.'
  const pdf = { ...article, type: 'pdf' as const, file: '/files/a.pdf' }
  detail = {
    ...card,
    ...pdf,
    highlights: [],
    points: [],
    text,
    textSource: 'file',
    passages: [passage(5, 'body', 'The second page, its words.', text.indexOf('The second'), 2)],
  }
  await mount(createElement(OwnPanel, { item: pdf, passage: 5 }), root => {
    assert.deepEqual(cited(root), ['The second page, its words.'])
    assert.equal(scrolled[0].getAttribute('data-at'), String(text.indexOf('The second')))
  })
})

// A card, a note or a picture's words are not in the saved text: the sidebar
// shows the words the answer read, marked. So does a passage of text the stage
// does not draw, a reel's captions say.
test('a passage the stage does not draw is shown marked in the sidebar', async () => {
  detail = articleFull([passage(1, 'body', 'First with a link here.', 0), passage(3, 'note', 'Read on the train')])
  await mount(createElement(CitedPassage, { item: article, passage: 3, inText: true }), root => {
    assert.equal(root.querySelector('.exp-sec-h')?.textContent, 'Cited')
    assert.equal(root.querySelector('mark.cite-mark')?.textContent, 'Read on the train')
  })
  // Drawn in the article: nothing to add beside it.
  await mount(createElement(CitedPassage, { item: article, passage: 1, inText: true }), root => {
    assert.equal(root.querySelector('.exp-sec'), null)
  })
  // The same passage on a stage that draws no text.
  await mount(createElement(CitedPassage, { item: article, passage: 1, inText: false }), root => {
    assert.equal(root.querySelector('mark.cite-mark')?.textContent, 'First with a link here.')
  })
})
