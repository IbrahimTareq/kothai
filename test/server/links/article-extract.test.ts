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
  assert.ok(!meta.wall)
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
    [Boolean(meta.wall), meta.siteTitle, meta.siteName, meta.author, meta.siteText],
    [false, 'A talk', 'YouTube', 'Someone', 'by Someone'],
  )
})

test('fetchLinkMeta: only an html page is judged a wall', async t => {
  stubFetch(t, () => html('Notes on _cf_chl_opt and cf-chl- tokens.', 'text/plain'))
  const meta = await fetchLinkMeta('https://example.com/notes.txt', 'note-6')
  assert.ok(!meta.wall)
})

const MB = 1024 * 1024
// 100 MB in 64 KB chunks, counting what was asked for.
function endless(head = '') {
  let pulled = 0
  const chunk = new TextEncoder().encode('a'.repeat(64 * 1024))
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(head))
    },
    pull(c) {
      if (pulled >= 100 * MB) return c.close()
      pulled += chunk.length
      c.enqueue(chunk)
    },
  })
  return { stream, pulled: () => pulled }
}

test('fetchLinkMeta: an oEmbed answer is read no further than its cap', async t => {
  const answer = endless('{"title":"')
  stubFetch(t, url =>
    url.includes('/oembed')
      ? new Response(answer.stream, { headers: { 'content-type': 'application/json' } })
      : html('<html><head><meta property="og:title" content="The page"></head></html>', 'text/plain'),
  )
  const meta = await fetchLinkMeta('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'note-7')
  assert.equal(meta.siteTitle, 'The page')
  assert.ok(answer.pulled() < 20 * MB, `read ${Math.round(answer.pulled() / MB)} MB`)
})

// The tags are read in the server's own process, from a page of a stranger's
// choosing: one unclosed <meta repeated took 840 ms at 100 KB, and ~80 s at
// the 1 MB scanned, six times a page.
test('fetchLinkMeta: a page built to be slow is read as fast as a plain one', async t => {
  const fill = (s: string) => s.repeat(Math.ceil(MB / s.length)).slice(0, MB)
  let body = ''
  stubFetch(t, () => html(body, 'text/plain'))
  const time = async (page: string) => {
    body = page
    const started = performance.now()
    await fetchLinkMeta('https://example.com/slow', 'note-8')
    return performance.now() - started
  }
  const plain = Math.min(await time(fill('a')), await time(fill('a')))
  for (const hostile of [
    fill('<meta x'),
    fill('<title '),
    `<meta property="og:title" ${fill(' content=')}>`,
    `<title>${fill('a')}`,
  ]) {
    const ms = await time(hostile)
    assert.ok(ms < 20 * plain + 200, `${hostile.slice(0, 20)}…: ${Math.round(ms)} ms, plain ${Math.round(plain)} ms`)
  }
})

test('fetchLinkMeta: tags are read in either attribute order and any case, and the first title wins', async t => {
  stubFetch(t, () =>
    html(
      `<html><HEAD><Title data-x=1>First &amp; best</Title><title>Second</title>
      <meta content="Desc" NAME='description'><META PROPERTY="og:site_name" CONTENT="Site"></HEAD></html>`,
      'text/plain',
    ),
  )
  const meta = await fetchLinkMeta('https://example.com/order', 'note-9')
  assert.deepEqual([meta.siteTitle, meta.siteText, meta.siteName], ['First & best', 'Desc', 'Site'])
})

test('mergeSiteText: real og:description wins position, oEmbed author still kept; either alone still works', () => {
  assert.equal(mergeSiteText('the real video description', 'by MrBeast'), 'the real video description\n\nby MrBeast')
  assert.equal(mergeSiteText('the real video description', null), 'the real video description')
  assert.equal(mergeSiteText(null, 'by MrBeast'), 'by MrBeast')
  assert.equal(mergeSiteText(null, null), null)
})
