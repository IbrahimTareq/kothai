// Link/video metadata: fetched once when a note is enriched (oEmbed where the
// provider registry knows the URL, OpenGraph tags for everything else), with
// the thumbnail downloaded into data/uploads — so cards show real titles and
// previews without ever hitting the network again.
import { findProvider } from '@extractus/oembed-extractor'
import { readCapped } from '../lib/ssrf.ts'
import { isInstagramPost, isTikTokPost } from '../lib/ytdlp.ts'
import type { Article } from './article.ts'
import { canonicalUrl } from './canonical.ts'
import { decodeEntities } from './entities.ts'
import { get, isSafeFetchUrl, isTransient, saveThumb } from './fetch.ts'
import { findAudio, isAppleEpisode, whyNoAudio } from './podcast.ts'
import type { Audio } from './podcast.ts'
import { fetchPost } from './post.ts'
import { readArticle } from './read-article.ts'
import { isWall, metaTag, openingTags } from './walls.ts'

const MAX_HTML = 1024 * 1024 // only scan the first 1 MB for meta tags

// As much of a page as is read. Past it, res.text() would buffer whatever the
// site sends; an article is far shorter.
const MAX_PAGE = 5 * 1024 * 1024
const MAX_OEMBED = 1024 * 1024 // a few fields of JSON; anything near this is not an answer

// The first <title> closed before any other tag opens.
function titleTag(html: string): string | null {
  for (const { end } of openingTags(html, 'title')) {
    const close = html.indexOf('<', end) // -1 when none: no </title>, and no <title> after
    if (html.slice(close, close + 8).toLowerCase() === '</title>')
      return decodeEntities(html.slice(end + 1, close)).trim() || null
  }
  return null
}

// Every TikTok page's title, whatever it holds. Taken, each photo post was
// titled this, and the card shows siteTitle ahead of the model's title.
const isTikTokShell = (url: string, title: string | null) =>
  title === 'TikTok - Make Your Day' && /(^|\.)tiktok\.com$/.test(new URL(url).hostname)

// ---- oEmbed --------------------------------------------------------------
// oEmbed gives clean JSON (title, author, thumbnail) without scraping. Which
// URLs have an oEmbed endpoint is a ~300-entry registry that churns
// constantly as providers come and go — the one part of this module that is
// genuinely somebody else's maintenance burden, so it is the one place a
// dependency earns its keep in an otherwise dependency-free server. The
// hand-rolled table this replaces covered exactly two providers (YouTube and
// Vimeo); the registry brings Reddit, Bluesky, Spotify, SoundCloud, Flickr
// and the rest. TikTok is in it too, but its oEmbed has returned no title,
// author or thumbnail since 2026-11-19, so a /photo/ link, the one kind yt-dlp
// does not read, has only the page's shell title (isTikTokShell above).
//
// Only PROVIDER DISCOVERY is delegated. The package's own extract() does its
// own fetching, which would route around safeFetch and the SSRF guard, so
// this takes the endpoint and fetches it through get() like every other
// outbound call in the server.
//
// Instagram post/reel/tv URLs never reach here — fetchLinkMeta short-circuits
// to yt-dlp (post.ts) first. Other instagram.com URLs (a bare
// profile link) would, and the registry does list them, pointing at Meta's
// graph.facebook.com endpoint — which requires an app access token and
// answers an anonymous caller with a 400/401 every single time. Skipping it
// costs nothing (the OpenGraph scrape below is what actually runs for those
// URLs either way) and saves an unauthenticated round-trip to the one domain
// this module is careful not to hammer.
const AUTHED_OEMBED_HOSTS = ['graph.facebook.com']

// The four fields of an oEmbed response this reads, out of the many the spec
// defines. Every one is `unknown`: JSON.parse answers unknown, and for this
// document that is the honest type — it comes from whichever site the user
// saved, and nothing here has checked it. str() below is how each is read.
interface OembedResponse {
  title?: unknown
  provider_name?: unknown
  author_name?: unknown
  thumbnail_url?: unknown
}

// The two narrowings the JSON boundary needs. Deliberately local rather than
// lifted into apps/server/lib/: that directory is the security floor, and a change
// there needs a test that fails without it (CLAUDE.md) — which a type-only
// migration has no business writing. apps/server/ai/providers/remote-endpoint.ts
// carries its own isRecord for the same reason; apps/server/import/untrusted.ts exports the fourth.
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// A non-string field reads as absent rather than being trusted into a note:
// for a string this is exactly the `field || null` the untyped version did,
// and a provider that answers `title: 42` no longer writes a number into
// siteTitle.
function str(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null
}

// Pure: url → the oEmbed API URL to call, or null when no provider matches
// (exported for tests; no network).
export function oembedEndpoint(url: string): string | null {
  if (!isSafeFetchUrl(url)) return null
  const provider = findProvider(url)
  if (!provider) return null
  try {
    // URL + searchParams rather than string concatenation: a handful of
    // registry endpoints already carry a query string of their own (e.g.
    // hearthis.at's `/oembed/?format=json`), which a naive `?url=` append
    // would corrupt into a second question mark.
    const api = new URL(provider.endpoint)
    if (AUTHED_OEMBED_HOSTS.includes(api.hostname)) return null
    api.searchParams.set('url', url)
    api.searchParams.set('format', 'json')
    return api.href
  } catch {
    return null
  }
}

// ---- Reddit -------------------------------------------------------------
// Reddit posts go through the generic oEmbed + OpenGraph path below: Reddit's
// oEmbed endpoint is the one route still open to a non-browser client, and it
// returns the post title and author. The richer `.json` rendering (selftext
// and comments) answers 403 to anonymous requests, from datacenter and home
// connections alike, so the fetcher and parser built for it were removed.

export function isRedditPost(url: string): boolean {
  try {
    const u = new URL(url)
    // Matches /r/<sub>/comments/<id>/... and the bare /comments/<id> form,
    // on reddit.com and its subdomains (old., new., np., www.).
    return /(^|\.)reddit\.com$/.test(u.hostname) && /(^|\/)comments\/[^/]+/.test(u.pathname)
  } catch {
    return false
  }
}

// Reddit's share sheet hands out /r/<sub>/s/<id> links, and those — not the
// canonical /comments/ ones — are what actually gets pasted in from the mobile
// apps. The oEmbed registry's pattern wants /comments/, so a share link skips
// it and the note is left titled "Reddit" by the shell page's <title>. They
// are plain redirects to the canonical post, so one redirect-following request
// turns a share link back into a URL oEmbed recognises.
//
// The share segment has to be the LAST one: a subreddit can be named `s`, and
// `/r/s/comments/<id>/...` is an ordinary post URL, not a share link.
export function isRedditShare(url: string): boolean {
  try {
    const u = new URL(url)
    return /(^|\.)reddit\.com$/.test(u.hostname) && /\/s\/[^/]+\/?$/.test(u.pathname)
  } catch {
    return false
  }
}

// Follows a share link and returns the canonical post URL, minus the share_id
// and utm_* params Reddit appends (they are tracking, and they would end up in
// the oEmbed lookup key). Returns null when it does not resolve to a post — a
// share link to a subreddit or a profile, or a dead id — so the caller can fall
// back to the URL it already had.
async function resolveRedditShare(url: string): Promise<string | null> {
  try {
    const res = await get(url, 'text/html,*/*')
    const u = new URL(res.url)
    const canonical = `${u.origin}${u.pathname}`
    return isRedditPost(canonical) ? canonical : null
  } catch {
    return null
  }
}

function isTikTokShortLink(url: string): boolean {
  const u = URL.parse(url)
  return Boolean(u && /^v[mt]\.tiktok\.com$/.test(u.hostname) && /^\/[\w-]+\/?$/.test(u.pathname))
}

// Real content wins by going first; oEmbed's author-only line (if any) still
// adds a little context rather than being thrown away. Pure, split out for
// testability — fetchLinkMeta's network calls aren't unit-tested.
export function mergeSiteText(ogDesc: string | null, oembedDesc: string | null): string | null {
  return [ogDesc, oembedDesc].filter(Boolean).join('\n\n') || null
}

// What a link contributes, whichever route produced it.
// `article` and `author` are optional because only some routes can fill them:
// a post has no article, Reddit has an article and no author, the generic
// oEmbed + OpenGraph path has both. Callers treat the whole thing as
// optional-per-field anyway — apply (understand/fetch.ts) copies across
// whichever fields came back truthy. `wall` too: only a page read here can be
// one.
export interface LinkMeta {
  siteTitle: string | null
  siteText: string | null
  siteName: string | null
  thumb: string | null
  thumbRatio?: number | null // width / height; see fetch.ts's saveThumb
  thumbSrc?: string | null // an image that failed only for now; see understand/fetch.ts's fetchImage
  article?: Article | null
  author?: string | null
  wall?: boolean // see walls.ts; nothing here is the saved page's
  moved?: boolean // see movedAway; the page's own fields are left out, as a wall's are
  slides?: (string | null)[] // files in data/uploads, in post order, null where one failed; Instagram only
  audio?: Audio | null // the episode, when the page is one's
  audioLater?: boolean // it could not be looked for just now
  audioNote?: string // why there is none, for the person
  frames?: number // how many this fetch wrote to understand/frames.ts's framesDir; posts only
}

// A parked domain or a site that sends its old addresses to its home page
// answers 200 with somebody else's title and words, which a re-read would
// write over the card. A new path on the same host is not that: an article
// whose slug changed is still the article. No landed address counts as the
// page asked for. Nor is m., mobile. or amp. another host: links shared from
// phones carry them, the pages are fetched with a desktop user agent that they
// redirect, and a re-save from a phone would never refresh its card.
export function movedAway(asked: string, landed: string): boolean {
  if (!landed || canonicalUrl(asked) === canonicalUrl(landed)) return false
  const from = new URL(asked)
  const to = new URL(landed)
  const host = (u: URL) => u.host.replace(/^(www|m|mobile|amp)\./, '')
  return host(from) !== host(to) || (to.pathname === '/' && from.pathname !== '/')
}

// `thumb` is the name of a file in data/uploads. Throws on total failure; partial results are fine.
//
// `reread`: this link has been read before. Only then can its page have moved:
// a first read follows a short link (youtu.be, bit.ly) to
// another host by design. `hasArticle`: the card already holds one. `video`:
// see post.ts's fetchPost.
export async function fetchLinkMeta(
  rawUrl: string,
  itemId: string,
  { reread = false, hasArticle = false, video = false } = {},
): Promise<LinkMeta> {
  // A short link is what TikTok's share button gives. post.ts follows it,
  // through the guard, and where it lands decides: yt-dlp followed it
  // unguarded, and one landing on a photo, which yt-dlp cannot read, failed
  // "No suitable extractor found". Anywhere but a video comes back to be read
  // as a page.
  let asked = rawUrl
  if (isInstagramPost(rawUrl) || isTikTokPost(rawUrl) || isTikTokShortLink(rawUrl)) {
    const read = await fetchPost(rawUrl, itemId, { video })
    if (typeof read !== 'string') return read
    asked = read
  }
  // Resolved before anything else looks at it, so oEmbed and the OpenGraph
  // scrape both see a canonical post URL — see isRedditShare.
  const url = isRedditShare(asked) ? (await resolveRedditShare(asked)) || asked : asked
  const meta: LinkMeta = { siteTitle: null, siteText: null, siteName: null, thumb: null, article: null, author: null }
  let thumbUrl: string | null = null

  let oembedDesc: string | null = null
  const endpoint = oembedEndpoint(url)
  if (endpoint) {
    try {
      const body: unknown = JSON.parse(await readCapped(await get(endpoint, 'application/json'), MAX_OEMBED))
      const d: OembedResponse = isRecord(body) ? body : {}
      meta.siteTitle = str(d.title)
      meta.siteName = str(d.provider_name)
      // Kept as its own field, not only folded into oembedDesc below. The
      // creator handle is an IDENTITY: enrich promotes it to the note's
      // `account`, which drives the account tag and lets a library be
      // filtered by creator. Instagram and TikTok posts learn it in post.ts;
      // every other platform can only learn it here.
      const authorName = str(d.author_name)
      meta.author = authorName?.trim() || null
      oembedDesc = authorName ? `by ${authorName}` : null
      thumbUrl = str(d.thumbnail_url)
    } catch {
      /* fall through to HTML scrape */
    }
  }

  // A parked domain or a home-page redirect gets no answer from oEmbed; a
  // platform redirecting its own short links does. youtu.be lands on
  // www.youtube.com, and judged moved, a link saved again had its description
  // overwritten by "by <channel>".
  const answered = Boolean(meta.siteTitle || oembedDesc || thumbUrl)

  // Always try the page's own og:description too, even when oEmbed already
  // supplied a title/thumbnail: oEmbed's author_name ("by MrBeast") carries
  // almost no topical signal for classify/embed — the actual video
  // description is what's worth having, and oEmbed never provides it.
  try {
    const res = await get(url, 'text/html,*/*')
    const contentType = res.headers.get('content-type') || ''
    // An audio file is not a page, and where a tracker in front of it sends us
    // does not make it a moved one.
    if (contentType.startsWith('audio/')) {
      await res.body?.cancel()
      meta.audio = await findAudio(url, { html: '', contentType, title: null, article: false })
      return meta
    }
    const page = await readCapped(res, MAX_PAGE)
    const html = page.slice(0, MAX_HTML)
    // Only parse when the body is actually HTML — a PDF or JSON response can
    // reach here (nothing upstream constrains the URL to a web page), and
    // handing either to Readability is wasted work at best. Mirrors the
    // content-type check saveThumb already does for images. Apple's page for an
    // episode is a shell around the show notes, which its lookup gives whole.
    const isHtml = contentType.includes('html')
    const article = isHtml && !isAppleEpisode(url) ? await readArticle(page, url) : null
    // safeFetch follows each redirect itself, so this is the last address.
    const moved = reread && !answered && movedAway(url, res.url)
    if (moved) {
      const to = new URL(res.url)
      console.warn(`[fetch] ${new URL(url).host} now sends ${to.host}${to.pathname} elsewhere`)
      meta.moved = true
    }
    if (moved || (isHtml && isWall({ title: titleTag(html), html: page, text: article?.text ?? '' }))) {
      // What oEmbed said stands: YouTube shows a server in the EU a consent
      // page, while its oEmbed answers with the video's title all the same.
      meta.wall = !answered
      meta.siteText = oembedDesc
    } else {
      const title = metaTag(html, 'og:title') || metaTag(html, 'twitter:title') || titleTag(html)
      // Apple's oEmbed names the show, not the episode.
      if (isAppleEpisode(url)) meta.siteTitle = title || meta.siteTitle
      meta.siteTitle ||= isTikTokShell(url, title) ? null : title
      if (!meta.siteName) meta.siteName = metaTag(html, 'og:site_name')
      const desc = metaTag(html, 'og:description') || metaTag(html, 'description')
      meta.siteText = mergeSiteText(desc, oembedDesc)
      thumbUrl = thumbUrl || metaTag(html, 'og:image') || metaTag(html, 'twitter:image')
      meta.article = article
      meta.audioNote = whyNoAudio(url) ?? undefined
      // The episode's page is kept whatever its audio does: the fetch is tried
      // again for that alone (understand/fetch.ts).
      meta.audio = await findAudio(url, { html, contentType, title, article: article !== null }).catch(e => {
        if (isTransient(e)) meta.audioLater = true
        return null
      })
      if (meta.audio?.notes) meta.siteText = meta.audio.notes
    }
  } catch (e) {
    // oEmbed's weaker signal is still better than nothing. Nothing at all is
    // the caller's to know: a site down for a minute was once kept as empty.
    if (!meta.siteTitle && !oembedDesc && !thumbUrl) throw e
    meta.siteText = oembedDesc
  }

  // Not swallowed: a 429 is not "no thumbnail" (a demo's GitHub card, for good).
  // A card with an article takes nothing from a read that found none (see
  // apply), and that has to be settled here: saveThumb writes under the item's
  // id, over the picture the card is showing.
  const wanted = !hasArticle || meta.article
  const src = wanted && thumbUrl && URL.canParse(thumbUrl, url) ? new URL(thumbUrl, url).href : null
  if (src) Object.assign(meta, await saveThumb(src, itemId).catch(e => ({ thumbSrc: isTransient(e) ? src : null })))
  return meta
}
