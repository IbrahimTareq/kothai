// fetchLinkMeta's read of a page: its tags, its article, and whether it is a
// wall. The network is a stubbed global fetch; the article is read in the
// real child process.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchLinkMeta, mergeSiteText } from '../../../apps/server/links/meta.ts'

const PARA =
  '<p>' +
  'Sourdough fermentation depends on wild yeast and lactic acid bacteria working together over many hours. '.repeat(6) +
  '</p>'

// get() calls the global fetch directly, so a stub is all that's needed. The
// fixtures carry no og:image, so saveThumb never fires.
function stubFetch(t: { after: (fn: () => void) => void }, answer: (url: string) => Response) {
  const original = globalThis.fetch
  // A real Response rather than an object literal carrying the fields get()
  // happens to read: the literal is not assignable to fetch's return type
  // without a cast, and a cast would let the stub drift from what fetch
  // really answers — which is the whole thing the content-type guard below is
  // being tested against.
  globalThis.fetch = async input => answer(String(input instanceof Request ? input.url : input))
  t.after(() => {
    globalThis.fetch = original
  })
}
const html = (body: string, contentType = 'text/html; charset=utf-8') =>
  new Response(body, { status: 200, headers: { 'content-type': contentType } })

const OG_PAGE = `<!DOCTYPE html><html><head>
  <title>Test Article</title>
  <meta property="og:title" content="A Baking Post">
  <meta property="og:description" content="Some thoughts on baking">
</head><body>
  <nav><a href="/">Home</a></nav>
  <article><h1>A Baking Post</h1>${PARA}<h2>Rising</h2>${PARA}</article>
</body></html>`

test('fetchLinkMeta: populates the article as Markdown alongside og tags for an html response', async t => {
  stubFetch(t, () => html(OG_PAGE))
  const meta = await fetchLinkMeta('https://example.com/bread', 'note-1')
  assert.equal(meta.siteTitle, 'A Baking Post')
  assert.ok(meta.article, 'expected article to be extracted')
  assert.match(meta.article.markdown, /^## Rising$/m)
  assert.match(meta.article.text, /Sourdough fermentation depends on wild yeast/)
  assert.equal(meta.wall, false)
})

test('fetchLinkMeta: skips extraction when the response is not html', async t => {
  // Same bytes, non-html content-type: the guard must stop Readability from
  // ever seeing it, so article stays null even though the body would parse.
  stubFetch(t, () => html(OG_PAGE, 'application/json'))
  const meta = await fetchLinkMeta('https://example.com/data', 'note-2')
  assert.equal(meta.article, null)
})

test('fetchLinkMeta: an article past the first megabyte is still read', async t => {
  const big = OG_PAGE.replace('</head>', `<script>${'x'.repeat(1.2 * 1024 * 1024)}</script></head>`)
  stubFetch(t, () => html(big))
  const meta = await fetchLinkMeta('https://example.com/heavy', 'note-3')
  assert.match(meta.article?.markdown ?? '', /^## Rising$/m)
})

test('fetchLinkMeta: a wall gives nothing from the page, and says so', async t => {
  stubFetch(t, () =>
    html(`<!DOCTYPE html><html><head><title>Just a moment...</title>
      <meta property="og:description" content="Checking your connection"></head>
      <body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>`),
  )
  const meta = await fetchLinkMeta('https://example.com/walled', 'note-4')
  assert.deepEqual([meta.wall, meta.siteTitle, meta.siteText, meta.article], [true, null, null, null])
})

// YouTube sends a server in the EU to a consent page; oEmbed answers anyway.
test('fetchLinkMeta: a wall in front of a page oEmbed already described keeps what oEmbed said', async t => {
  stubFetch(t, url =>
    url.includes('/oembed')
      ? Response.json({ title: 'A talk', author_name: 'Someone', provider_name: 'YouTube' })
      : html(`<!DOCTYPE html><html><head><title>Before you continue to YouTube</title></head>
          <body><form action="https://consent.youtube.com/save" class="consent-form"><button>Accept all</button></form></body></html>`),
  )
  const meta = await fetchLinkMeta('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'note-5')
  assert.deepEqual(
    [meta.wall, meta.siteTitle, meta.siteName, meta.author, meta.siteText],
    [false, 'A talk', 'YouTube', 'Someone', 'by Someone'],
  )
})

test('mergeSiteText: real og:description wins position, oEmbed author still kept; either alone still works', () => {
  assert.equal(mergeSiteText('the real video description', 'by MrBeast'), 'the real video description\n\nby MrBeast')
  assert.equal(mergeSiteText('the real video description', null), 'the real video description')
  assert.equal(mergeSiteText(null, 'by MrBeast'), 'by MrBeast')
  assert.equal(mergeSiteText(null, null), null)
})
