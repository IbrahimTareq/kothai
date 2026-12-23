// Tests for meta.ts's oEmbed provider discovery.
//
// Two halves:
//   - oembedEndpoint() is pure URL math over the REAL @extractus registry.
//     These deliberately do not mock the provider data: the entire reason the
//     package is a dependency is that the ~300-entry registry is not ours to
//     keep current, and a test against a stubbed registry would prove nothing
//     about whether TikTok is actually in it.
//   - the fetchLinkMeta integration mocks apps/server/lib/ssrf.ts (the seam get()
//     calls) so the wiring can be asserted with no network at all. Mocking
//     THERE and not at global fetch is the point of the exercise: it proves
//     the oEmbed lookup goes through the guarded get(), and not through the
//     package's own extract(), which does its own unguarded fetching.
//
// Mocks are installed before meta.ts is imported — mock.module only affects
// modules resolved after it runs, so a static import of the subject at the
// top of the file would silently bind the real implementation.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

interface Stub {
  json?: unknown
  text?: string
  contentType?: string
}

let responses: Record<string, Stub> // url → { json?, text?, contentType }
let fetched: string[] // every url safeFetch saw, in order

function respond(url: string) {
  const r = responses[url]
  if (!r) return { ok: false, status: 404, headers: new Headers(), text: async () => '', json: async () => ({}) }
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': r.contentType || 'application/json' }),
    text: async () => r.text ?? '',
    // Pages and oEmbed answers are read as a stream (readCapped).
    body: new Response(r.json === undefined ? (r.text ?? '') : JSON.stringify(r.json)).body,
    json: async () => r.json ?? {},
  }
}

const realSsrf = await import('../../../apps/server/lib/ssrf.ts')
mock.module('../../../apps/server/lib/ssrf.ts', {
  namedExports: {
    ...realSsrf,
    safeFetch: async (url: string) => {
      fetched.push(url)
      return respond(url)
    },
  },
})

const { oembedEndpoint, fetchLinkMeta } = await import('../../../apps/server/links/meta.ts')

// oembedEndpoint answers `string | null` — null is a real answer for a URL no
// provider claims, and half the tests below assert exactly that. This is for
// the other half, where a null would mean the registry stopped listing a
// provider: it fails there, naming the URL, rather than silently keying a
// response stub under "null".
function endpointOf(url: string): string {
  const api = oembedEndpoint(url)
  assert.ok(api, `the registry no longer resolves an oEmbed endpoint for ${url}`)
  return api
}

// ---- provider discovery (pure, real registry) ----------------------------

test('oembedEndpoint resolves the providers the hand-rolled table used to cover', () => {
  assert.match(endpointOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), /^https:\/\/www\.youtube\.com\/oembed\?/)
  assert.match(endpointOf('https://youtu.be/dQw4w9WgXcQ'), /^https:\/\/www\.youtube\.com\/oembed\?/)
  assert.match(endpointOf('https://vimeo.com/123456'), /^https:\/\/vimeo\.com\/api\/oembed\.json\?/)
})

test('oembedEndpoint resolves TikTok — the provider this package was adopted for', () => {
  const api = endpointOf('https://www.tiktok.com/@someone/video/1234567890')
  assert.match(api, /^https:\/\/www\.tiktok\.com\/oembed\?/)
  const q = new URL(api).searchParams
  assert.equal(q.get('url'), 'https://www.tiktok.com/@someone/video/1234567890')
  assert.equal(q.get('format'), 'json')
})

test('oembedEndpoint percent-encodes the target url into the query, never concatenates it', () => {
  const api = endpointOf('https://vimeo.com/123?a=1&b=2')
  assert.equal(new URL(api).searchParams.get('url'), 'https://vimeo.com/123?a=1&b=2')
  // One '?' only — the target url's own query must not leak into the
  // endpoint's query structure.
  assert.equal(api.split('?').length, 2)
})

test('oembedEndpoint returns null for an unknown provider and for non-http(s) input', () => {
  assert.equal(oembedEndpoint('https://example.com/some/page'), null)
  assert.equal(oembedEndpoint('file:///etc/passwd'), null)
  assert.equal(oembedEndpoint('javascript:alert(1)'), null)
  assert.equal(oembedEndpoint('not a url'), null)
  assert.equal(oembedEndpoint(''), null)
})

test("oembedEndpoint skips Meta's token-gated graph endpoint rather than spending a doomed request on it", () => {
  // The registry DOES list instagram.com, pointing at
  // graph.facebook.com/.../instagram_oembed — which 400s for any caller
  // without an app access token. Post/reel/tv URLs never get here anyway
  // (fetchLinkMeta short-circuits to yt-dlp first), but a
  // bare profile URL would.
  assert.equal(oembedEndpoint('https://www.instagram.com/reel/ABC123/'), null)
  assert.equal(oembedEndpoint('https://www.instagram.com/chefsteps/'), null)
  assert.equal(oembedEndpoint('https://www.facebook.com/some/post/1'), null)
})

// ---- fetchLinkMeta integration (mocked transport, no network) -------------

// Not a TikTok: those are read through yt-dlp (post.ts).
const VIDEO = 'https://vimeo.com/76979871'

test('fetchLinkMeta: a video URL is resolved via the registry and fetched through the guarded get()', async () => {
  fetched = []
  responses = {
    [endpointOf(VIDEO)]: {
      json: {
        title: 'three ingredient brown butter pasta #pasta #recipe',
        author_name: 'chef',
        provider_name: 'Vimeo',
      },
    },
    // Page scrape returns no og tags, so oEmbed's fields must survive it.
    [VIDEO]: { text: '<html><head></head><body></body></html>', contentType: 'text/html' },
  }

  const meta = await fetchLinkMeta(VIDEO, 'note-1')

  assert.ok(fetched.includes(endpointOf(VIDEO)), 'the oEmbed endpoint went through safeFetch, not the package')
  // The caption arrives as oEmbed `title` — for a short video that IS the
  // caption, and it may be the only text the save has to be retrieved by.
  assert.equal(meta.siteTitle, 'three ingredient brown butter pasta #pasta #recipe')
  assert.equal(meta.siteName, 'Vimeo')
  assert.equal(
    meta.siteText,
    'by chef',
    'author_name still becomes the weak-signal siteText when the page has no og:description',
  )
})

test('fetchLinkMeta: mergeSiteText behaviour is unchanged — the real og:description wins, the oEmbed author line trails it', async () => {
  fetched = []
  responses = {
    [endpointOf(VIDEO)]: { json: { title: 'T', author_name: 'chef', provider_name: 'Vimeo' } },
    [VIDEO]: {
      text: '<html><head><meta property="og:description" content="The real description."></head></html>',
      contentType: 'text/html',
    },
  }
  const meta = await fetchLinkMeta(VIDEO, 'note-2')
  assert.equal(meta.siteText, 'The real description.\n\nby chef')
})

test('fetchLinkMeta: an unknown provider skips oEmbed entirely and still scrapes OpenGraph', async () => {
  fetched = []
  const url = 'https://example.com/an/article'
  responses = {
    [url]: {
      text: '<html><head><meta property="og:title" content="An Article"><meta property="og:site_name" content="Example"></head></html>',
      contentType: 'text/html',
    },
  }
  const meta = await fetchLinkMeta(url, 'note-3')
  assert.deepEqual(fetched, [url], 'exactly one fetch — no speculative oEmbed call for a URL no provider claims')
  assert.equal(meta.siteTitle, 'An Article')
  assert.equal(meta.siteName, 'Example')
})

// yt-dlp reads TikTok videos only, so a photo post is read off its page, whose
// <title> is always the shell's. Taken, every photo post was titled "TikTok -
// Make Your Day", and the card shows siteTitle ahead of the model's title.
test("fetchLinkMeta: a TikTok page's shell title is never taken for the post's", async () => {
  const photo = 'https://www.tiktok.com/@chef/photo/7300000000000000001'
  const shell = 'TikTok - Make Your Day'
  for (const head of [
    `<title>${shell}</title>`,
    `<meta property="og:title" content="${shell}"><title>${shell}</title>`,
  ]) {
    fetched = []
    responses = {
      [photo]: {
        text: `<html><head>${head}<meta property="og:description" content="Same-day sourdough"></head></html>`,
        contentType: 'text/html',
      },
    }
    const meta = await fetchLinkMeta(photo, 'note-tt')
    assert.equal(meta.siteTitle, null, head)
    assert.equal(meta.siteText, 'Same-day sourdough')
  }
  // Elsewhere a page may well be called that.
  const other = 'https://example.com/a'
  responses = { [other]: { text: `<html><head><title>${shell}</title></head></html>`, contentType: 'text/html' } }
  assert.equal((await fetchLinkMeta(other, 'note-tt2')).siteTitle, shell)
})

test('fetchLinkMeta: a failing oEmbed endpoint falls through to the OpenGraph scrape instead of throwing', async () => {
  fetched = []
  responses = {
    // No entry for the oEmbed endpoint → respond() 404s, which get() throws on.
    [VIDEO]: {
      text: '<html><head><meta property="og:title" content="Scraped Title"></head></html>',
      contentType: 'text/html',
    },
  }
  const meta = await fetchLinkMeta(VIDEO, 'note-4')
  assert.equal(meta.siteTitle, 'Scraped Title')
})

test('fetchLinkMeta: oEmbed fields that are not strings read as absent rather than landing in the note', async () => {
  // oEmbed responses are documents from whichever site the user saved, and
  // nothing validates them. A provider answering `title: 42` used to write a
  // number straight into siteTitle, and a non-string thumbnail_url was
  // resolved against the page URL and fetched — a doomed request for a
  // thumbnail that was never a URL.
  fetched = []
  responses = {
    [endpointOf(VIDEO)]: {
      json: { title: 42, provider_name: { name: 'Vimeo' }, author_name: ['chef'], thumbnail_url: 7 },
    },
    // No og tags, so nothing masks what oEmbed contributed.
    [VIDEO]: { text: '<html><head></head><body></body></html>', contentType: 'text/html' },
  }

  const meta = await fetchLinkMeta(VIDEO, 'note-5')

  assert.equal(meta.siteTitle, null)
  assert.equal(meta.siteName, null)
  assert.equal(meta.siteText, null, 'a non-string author_name produces no "by …" line either')
  assert.deepEqual(
    fetched,
    [endpointOf(VIDEO), VIDEO],
    'the oEmbed call and the page scrape only — no thumbnail download for a thumbnail_url that is not a string',
  )
})
