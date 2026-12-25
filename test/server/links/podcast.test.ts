// A link to an episode finds its audio (links/podcast.ts), and what the fetch of
// a link does with it (links/meta.ts). The network is answered from fixtures.
import { test, mock, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

let answers: Record<string, () => Response> = {}
let asked: string[] = []
const realSsrf = await import('../../../apps/server/lib/ssrf.ts')
mock.module('../../../apps/server/lib/ssrf.ts', {
  namedExports: {
    ...realSsrf,
    safeFetch: async (url: string) => {
      asked.push(url)
      return answers[url]?.() ?? new Response(null, { status: 404 })
    },
  },
})
const { findAudio } = await import('../../../apps/server/links/podcast.ts')
const { fetchLinkMeta } = await import('../../../apps/server/links/meta.ts')

const PAGE = 'https://show.example/episodes/sleep'
const html = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html' } })
const json = (body: unknown) => () => Response.json(body)
const page = (head: string, body = '') => `<html><head>${head}</head><body>${body}</body></html>`
const FEED_LINK = '<link rel="alternate" type="application/rss+xml" href="/feed.xml">'
const FEED = 'https://show.example/feed.xml'
const feed = (title: string, audio = 'https://cdn.example/feed.mp3') =>
  html(
    `<rss><item><title>${title}</title><description>Show notes.</description><enclosure url="${audio}" type="audio/mpeg"/></item></rss>`,
  )
const find = (
  markup: string,
  more: { title?: string | null; article?: boolean; contentType?: string } = {},
  url = PAGE,
) => findAudio(url, { html: markup, contentType: 'text/html', title: 'Sleep', article: false, ...more })
const at = async (...a: Parameters<typeof find>) => (await find(...a))?.url ?? null

beforeEach(() => {
  answers = {}
  asked = []
})

test('a link to an audio file is its own episode', async () => {
  const got = await find('', { contentType: 'audio/mpeg' }, 'http://cdn.example/a.mp3')
  assert.deepEqual(got, { url: 'https://cdn.example/a.mp3', seconds: null, notes: null })
  assert.deepEqual(asked, [])
})

test('the page’s own word comes first, then its player, then its feed', async () => {
  answers[FEED] = feed('Sleep')
  const og = '<meta property="og:audio" content="https://cdn.example/og.mp3">'
  const player = '<audio controls src="/tag.mp3"></audio>'
  assert.equal(await at(page(og + FEED_LINK, player)), 'https://cdn.example/og.mp3')
  assert.equal(await at(page(FEED_LINK, player)), 'https://show.example/tag.mp3')
  const source = '<video><source src="/v.mp4"></video><audio><source type="audio/mpeg" src="/source.mp3"></audio>'
  assert.equal(await at(page(FEED_LINK, source)), 'https://show.example/source.mp3')
  assert.deepEqual(asked, [])
  assert.deepEqual(await find(page(FEED_LINK)), {
    url: 'https://cdn.example/feed.mp3',
    seconds: null,
    notes: 'Show notes.',
  })
  assert.equal(await at(page('')), null)
})

test('only an http address comes back, as https', async () => {
  for (const src of ['javascript:alert(1)', 'data:audio/mp3;base64,AA', 'file:///etc/passwd', 'blob:https://x/1', ''])
    assert.equal(await at(page(`<meta property="og:audio" content="${src}">`)), null, src)
  assert.equal(
    await at(page('<meta property="og:audio" content="http://cdn.example/a.mp3">')),
    'https://cdn.example/a.mp3',
  )
})

const APPLE = 'https://podcasts.apple.com/us/podcast/a-show/id1545953110?i=1000809214560'
const LOOKUP = 'https://itunes.apple.com/lookup?id=1545953110&entity=podcastEpisode&limit=200'
const SHOW = { kind: 'podcast', wrapperType: 'track', trackId: 1545953110, trackTimeMillis: 2218, feedUrl: FEED }
const EPISODE = {
  wrapperType: 'podcastEpisode',
  trackId: 1000809214560,
  episodeUrl: 'https://cdn.example/apple.mp3',
  trackTimeMillis: 2218000,
  description: 'With Tony Hawk.\n\nMore &amp; more.',
}

test('an Apple Podcasts episode is found among its show’s newest', async () => {
  answers[LOOKUP] = json({
    results: [SHOW, { ...EPISODE, trackId: 7, episodeUrl: 'https://cdn.example/7.mp3' }, EPISODE],
  })
  assert.deepEqual(await find('', { article: true }, APPLE), {
    url: 'https://cdn.example/apple.mp3',
    seconds: 2218,
    notes: 'With Tony Hawk.\n\nMore & more.',
  })
  assert.deepEqual(asked, [LOOKUP])
})

test('one older than those is looked for by title in the show’s feed', async () => {
  answers[LOOKUP] = json({ results: [SHOW] })
  answers[FEED] = feed('Sleep')
  assert.equal(await at('', {}, APPLE), 'https://cdn.example/feed.mp3')
  assert.deepEqual(asked, [LOOKUP, FEED])
})

test('a link to a whole show is not an episode', async () => {
  assert.equal(await at('', {}, 'https://podcasts.apple.com/us/podcast/a-show/id1545953110'), null)
  assert.deepEqual(asked, [])
})

test('a lookup that is down is not an answer', async () => {
  answers[LOOKUP] = () => new Response(null, { status: 503 })
  await assert.rejects(find('', {}, APPLE), (e: Error & { status?: number }) => e.status === 503)
})

test('a page with an article is an episode only when it says so or its feed does', async () => {
  answers[FEED] = feed('Another one')
  const clip = '<audio src="/listen-to-this-article.mp3"></audio>'
  assert.equal(await at(page(FEED_LINK, clip), { article: true }), null)
  answers[FEED] = feed('Sleep')
  assert.equal(await at(page(FEED_LINK, clip), { article: true }), 'https://cdn.example/feed.mp3')
  assert.equal(
    await at(page('<meta property="og:audio" content="/og.mp3">', clip), { article: true }),
    'https://show.example/og.mp3',
  )
})

// 280 KB of them held the server 1.8 s and 1 MB 20 s, with nobody able to use it.
test('a page of nothing but players does not hold the server', async () => {
  const pages = ['<audio>'.repeat(140_000), `${'<audio>'.repeat(10_000)}${'<source>'.repeat(20_000)}</audio>`]
  for (const markup of pages) {
    const began = performance.now()
    assert.equal(await at(markup), null)
    assert.ok(performance.now() - began < 1_000, `${Math.round(performance.now() - began)} ms`)
  }
})

test('neither Spotify nor YouTube is asked for audio', async () => {
  const preview = page('<meta property="og:audio" content="https://p.scdn.co/preview.mp3">')
  for (const url of [
    'https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk',
    'https://open.spotify.com/intl-de/show/2MAi0BvDc6GTFvKFPXnkCL?si=1',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  ])
    assert.equal(await at(preview, {}, url), null, url)
})

// ---- what the fetch of a link makes of it ------------------------------------

test('a fetched episode has its audio, and its show notes as what the page says', async () => {
  answers[PAGE] = html(page(`<title>Sleep</title><meta name="description" content="Short.">${FEED_LINK}`))
  answers[FEED] = feed('Sleep')
  const meta = await fetchLinkMeta(PAGE, 'n')
  assert.deepEqual(meta.audio, { url: 'https://cdn.example/feed.mp3', seconds: null, notes: 'Show notes.' })
  assert.deepEqual([meta.siteTitle, meta.siteText, meta.article], ['Sleep', 'Show notes.', null])
})

// Read to 5 MB as if it were a page, and called moved when a tracker in front of
// the file sent it on to another host.
test('an audio file is not read as a page', async () => {
  const url = 'https://cdn.example/a.mp3'
  let cancelled = false
  answers[url] = () => {
    const body = new ReadableStream({
      cancel() {
        cancelled = true
      },
    })
    return Object.defineProperty(new Response(body, { headers: { 'content-type': 'audio/mpeg' } }), 'url', {
      value: 'https://other.example/x.mp3',
    })
  }
  const meta = await fetchLinkMeta(url, 'n', { reread: true })
  assert.deepEqual([meta.audio?.url, meta.moved, meta.siteTitle, cancelled], [url, undefined, null, true])
})

test('an article keeps its article, whatever plays on its page', async () => {
  const prose = 'Sourdough fermentation depends on wild yeast and bacteria working together. '.repeat(10)
  const body = `<audio src="/listen.mp3"></audio><article><h1>Bread</h1><p>${prose}</p></article>`
  answers[PAGE] = html(page('<title>Bread</title>', body))
  const meta = await fetchLinkMeta(PAGE, 'n')
  assert.ok(meta.article)
  assert.equal(meta.audio, null)
})

test('a Spotify episode says why it has no transcript', async () => {
  const why = "Spotify doesn't let other apps read its episodes. Share it from Apple Podcasts or the show's site."
  const episode = 'https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk'
  answers[episode] = html(page('<title>An episode</title>'))
  assert.equal((await fetchLinkMeta(episode, 'n')).audioNote, why)
  const song = 'https://open.spotify.com/track/4rOoJ6Egrf8K2IrywzwOMk'
  answers[song] = html(page('<title>A song</title>'))
  assert.equal((await fetchLinkMeta(song, 'n')).audioNote, undefined)
})

// Apple's oEmbed names the show: every episode saved was titled "Huberman Lab".
test('an Apple episode is titled as itself, not as its show', async () => {
  answers[APPLE] = html(page('<meta property="og:title" content="Sleep">'))
  answers[LOOKUP] = json({ results: [EPISODE] })
  for (const u of [`https://podcasts.apple.com/api/oembed?url=${encodeURIComponent(APPLE)}&format=json`])
    answers[u] = json({ title: 'A show', provider_name: 'Apple Podcasts' })
  const meta = await fetchLinkMeta(APPLE, 'n')
  assert.ok(
    asked.some(u => u.includes('oembed')),
    'oEmbed was asked',
  )
  assert.deepEqual([meta.siteTitle, meta.audio?.seconds], ['Sleep', 2218])
})

test('audio that could not be looked for now is asked for again, and the page is kept', async () => {
  answers[APPLE] = html(page('<meta property="og:title" content="Sleep">'))
  answers[LOOKUP] = () => new Response(null, { status: 503 })
  const later = await fetchLinkMeta(APPLE, 'n')
  assert.deepEqual([later.siteTitle, later.audio, later.audioLater], ['Sleep', null, true])
  answers[LOOKUP] = json({ results: [] })
  assert.equal((await fetchLinkMeta(APPLE, 'n')).audioLater, undefined)
})
