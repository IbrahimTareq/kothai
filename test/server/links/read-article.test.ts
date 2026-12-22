// readArticle: a page's article, read in a child the server can kill.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readArticle } from '../../../apps/server/links/read-article.ts'

const PAGE_URL = 'https://bake.example/posts/1'
const PROSE = 'Sourdough fermentation depends on wild yeast and lactic acid bacteria working together. '.repeat(6)
const page = (body: string) =>
  `<!DOCTYPE html><html><head><title>Bread</title></head><body><article><h1>Bread</h1>${body}</article></body></html>`

// Runs readArticle while counting this process's timer ticks: a server whose
// main thread is held by a parse gets none.
async function timed(html: string) {
  let ticks = 0
  const tick = setInterval(() => ticks++, 50)
  const start = Date.now()
  try {
    const article = await readArticle(html, PAGE_URL, { limits: { deadlineMs: 1_000 } })
    const elapsed = Date.now() - start
    // Well inside the 15 s default: the test's deadline reached the child.
    assert.ok(elapsed < 3_000, `stopped after ${elapsed} ms`)
    return { article, ticks, expected: elapsed / 50 }
  } finally {
    clearInterval(tick)
  }
}

test('an ordinary article comes back from the child', async () => {
  const article = await readArticle(
    page(`<p>${PROSE}</p><h2>Rising</h2><p>${PROSE}</p><img src="/loaf.jpg" alt="A loaf">`),
    PAGE_URL,
  )
  assert.ok(article, 'expected an article')
  assert.match(article.markdown, /^## Rising$/m)
  assert.match(article.markdown, /^!\[A loaf\]\(kothai-picture:0\)$/m)
  assert.deepEqual(article.pictures, [{ src: 'https://bake.example/loaf.jpg', alt: 'A loaf' }])
  assert.match(article.text, /Sourdough fermentation/)
})

// linkedom's parseHTML is quadratic in unclosed tags and runs before any
// guard: 1 MB of <b> held the server for 30–39 s.
test('a page that would freeze the parser costs its article, not the server', async t => {
  const logged = t.mock.method(console, 'error', () => {}).mock
  const { article, ticks, expected } = await timed('<b>'.repeat(350_000))
  assert.equal(article, null)
  assert.ok(ticks >= expected / 2, `this process kept answering: ${ticks} of ${expected.toFixed(0)} ticks`)
  assert.match(logged.calls.map(c => c.arguments.join(' ')).join('\n'), /bake\.example.*timeout/)
})

// linkedom rebuilds `attributes` on each access, and Readability reads it per
// element: one <font> with 24,000 attributes (200 KB) held the server 28.7 s.
test('a font tag with thousands of attributes costs its article, not the server', async t => {
  t.mock.method(console, 'error', () => {})
  const attrs = Array.from({ length: 24_000 }, (_, i) => `a${i}="1"`).join(' ')
  const { article, ticks, expected } = await timed(page(`<p>${PROSE}</p><font ${attrs}>hello</font>`))
  assert.equal(article, null)
  assert.ok(ticks >= expected / 2, `this process kept answering: ${ticks} of ${expected.toFixed(0)} ticks`)
})

test('a malformed answer is no article', async t => {
  const logged = t.mock.method(console, 'error', () => {}).mock
  const child = fileURLToPath(new URL('../../fixtures/article-child-odd.ts', import.meta.url))
  const ok = { markdown: 'words', text: 'words', pictures: [{ src: 'https://bake.example/a.jpg', alt: '' }] }
  const odd = [
    'just words',
    { nothing: true },
    { article: 'words' },
    { article: { ...ok, markdown: 7 } },
    { article: { ...ok, text: ['not', 'text'] } },
    { article: { ...ok, pictures: 'none' } },
    { article: { ...ok, pictures: [{ src: 7, alt: '' }] } },
    { article: { ...ok, pictures: [null] } },
    { article: { ...ok, pictures: [{ src: 'javascript:alert(1)', alt: '' }] } },
    { article: { ...ok, pictures: [{ src: '/relative.jpg', alt: '' }] } },
    { article: { ...ok, markdown: 'x'.repeat(500_001) } },
    { article: { ...ok, pictures: Array.from({ length: 31 }, () => ok.pictures[0]) } },
  ]
  for (const answer of odd) assert.equal(await readArticle(JSON.stringify(answer), PAGE_URL, { child }), null)
  assert.deepEqual(await readArticle(JSON.stringify({ article: ok }), PAGE_URL, { child }), ok, 'the fixture answers')
  const lines = logged.calls.map(c => c.arguments.join(' '))
  assert.equal(lines.length, odd.length, 'one line each')
  assert.match(lines[0], /bake\.example.*broken/)
})
