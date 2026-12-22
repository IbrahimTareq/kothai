// A link whose site has since parked, or sends every old address to its home
// page, answers 200 with somebody else's title and words. A re-read must not
// write those over the card. A first read still follows a short link wherever
// it lands: youtu.be, vm.tiktok.com and bit.ly all end on another host.
import { test, mock, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const answers = new Map<string, () => Response>()
const asked: string[] = []
const realSsrf = await import('../../../apps/server/lib/ssrf.ts')
mock.module('../../../apps/server/lib/ssrf.ts', {
  namedExports: {
    ...realSsrf,
    safeFetch: async (url: string) => {
      asked.push(url)
      const answer = answers.get(new URL(url).hostname)
      if (!answer) throw new TypeError('fetch failed')
      return answer()
    },
  },
})
const { fetchLinkMeta, movedAway } = await import('../../../apps/server/links/meta.ts')

beforeEach(() => {
  answers.clear()
  asked.length = 0
})

const html =
  (landed: string, head = '<meta property="og:title" content="Buy this domain">') =>
  () => {
    const res = new Response(
      `<html><head>${head}</head><body><article><p>${'A long sentence of the page. '.repeat(60)}</p></article></body></html>`,
      { headers: { 'content-type': 'text/html' } },
    )
    Object.defineProperty(res, 'url', { value: landed })
    return res
  }

test('the same page reached by https, www or a trailing slash has not moved', () => {
  assert.equal(movedAway('http://example.com/a', 'https://www.example.com/a/'), false)
  assert.equal(movedAway('http://example.com/a', 'https://www.example.com/a/?utm_source=x'), false)
  assert.equal(movedAway('http://example.com/a', ''), false)
})

test('a page that lands on another site or on the home page has moved', () => {
  assert.equal(movedAway('https://blog.example/post', 'https://parked.example/'), true)
  assert.equal(movedAway('https://example.com/post', 'https://example.com/'), true)
  assert.equal(movedAway('https://example.com/old-slug', 'https://example.com/new-slug'), false)
})

test('a moved page gives none of its own fields', async t => {
  const warned = t.mock.method(console, 'warn', () => {})
  answers.set('example.com', html('https://parked.example/'))
  const meta = await fetchLinkMeta('https://example.com/a', 'n', { reread: true })
  assert.deepEqual([meta.moved, meta.wall, meta.siteTitle, meta.siteText, meta.article], [true, true, null, null, null])
  assert.deepEqual(
    warned.mock.calls.map(c => c.arguments[0]),
    ['[fetch] example.com now sends parked.example/ elsewhere'],
  )
})

test('a first read of a short link gives the page it lands on', async () => {
  answers.set('bit.ly', html('https://example.com/post'))
  const meta = await fetchLinkMeta('https://bit.ly/abc', 'n')
  assert.equal(meta.moved, undefined)
  assert.equal(meta.siteTitle, 'Buy this domain')
  assert.ok(meta.article)
})

test('a re-read of a page that moved within its own site is that page', async () => {
  answers.set('example.com', html('https://example.com/new-slug'))
  const meta = await fetchLinkMeta('https://example.com/old-slug', 'n', { reread: true })
  assert.equal(meta.siteTitle, 'Buy this domain')
})

test('what oEmbed said of a moved page stands', async t => {
  t.mock.method(console, 'warn', () => {})
  answers.set('www.youtube.com', () => {
    // The oEmbed call and the watch page share a host; the page is second.
    answers.set('www.youtube.com', html('https://consent.youtube.com/m'))
    return Response.json({ title: 'The video', author_name: 'someone' })
  })
  const meta = await fetchLinkMeta('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'n', { reread: true })
  assert.deepEqual([meta.moved, meta.wall, meta.siteTitle, meta.siteText], [true, false, 'The video', 'by someone'])
})

// A thumbnail is saved under the item's id, over the file the card shows, so
// refusing it later in apply is too late.
test('a page with no article never has its picture saved over an article card’s', async () => {
  const picture = '<meta property="og:image" content="https://img.example/parked.png">'
  answers.set('example.com', () => {
    const res = new Response(`<html><head>${picture}</head></html>`, { headers: { 'content-type': 'text/html' } })
    Object.defineProperty(res, 'url', { value: 'https://example.com/a' })
    return res
  })
  await fetchLinkMeta('https://example.com/a', 'n', { reread: true, hasArticle: true })
  assert.deepEqual(asked, ['https://example.com/a'])
})
