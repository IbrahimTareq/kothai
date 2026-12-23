// The rest of an Instagram carousel, scraped off the public embed page, for the
// slides job. A post's own metadata is read through yt-dlp (post.ts).
import { MAX_HTML, get, isSafeFetchUrl, saveThumb } from './fetch.ts'

// Built from origin+pathname rather than string-concatenating onto the raw
// URL: a naive `url.replace(/\/?$/, '/') + 'embed/'` mangles any URL that
// carries a query string (e.g. the `?igsh=...` share-link param Instagram
// appends by default) — 'https://ig.com/p/ABC/?igsh=x' becomes
// '.../?igsh=x/embed/', which 404s. Dropping query/fragment and rebuilding
// from the parsed parts sidesteps that entirely.
//
// Targets /embed/captioned/ specifically, not /embed/: the plain /embed/
// page renders the media and chrome but does NOT emit the <div
// class="Caption"> block (that's the variant IG's own embed.js requests for
// data-instgrm-captioned). A trailing /embed/ or /embed/captioned/ segment is
// stripped first so pasting an embed link back in (isInstagramPost matches
// those too, since they still start with /p/, /reel/, /tv/) doesn't produce
// .../embed/embed/captioned/.
// Returns null for non-URL input since this is exported and may see
// arbitrary strings.
export function instagramEmbedUrl(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  // Anchored to a leading '/' so this only strips an actual /embed/ or
  // /embed/captioned/ PATH SEGMENT — not just a trailing "embed/" substring.
  // Without the leading `\/`, a shortcode that happens to end in "embed"
  // (e.g. /p/Cxyzembed/) would have "embed/" chopped out of the middle of
  // it, corrupting the shortcode and 404ing silently.
  const pathname = u.pathname.replace(/\/?$/, '/').replace(/\/embed\/(?:captioned\/)?$/, '/')
  return `${u.origin}${pathname}embed/captioned/`
}

// Pure delay math, split out from igThrottle so it's testable without real
// timers or mutating module state. lastFetch=0 (module hasn't fetched IG yet
// this session) always yields <=0: the first fetch of a session never waits.
export function nextIgFetchDelay(now: number, lastFetch: number, jitter = 0): number {
  return Math.max(0, lastFetch + 2500 + jitter - now)
}

// >=2.5s + jitter between embed-page fetches: hammering Meta gets the IP
// soft-banned. Module-level state: two that
// overlap would both read the old time and go out together.
let lastIgFetch = 0
async function igThrottle() {
  const wait = nextIgFetchDelay(Date.now(), lastIgFetch, Math.floor(Math.random() * 500))
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastIgFetch = Date.now()
}

// The embed page, behind the throttle.
async function fetchInstagramEmbed(url: string): Promise<string> {
  await igThrottle()
  const embedUrl = instagramEmbedUrl(url)
  // Unreachable: every caller reaches here past isInstagramPost(), which
  // already parsed this URL, and instagramEmbedUrl returns null only for a
  // string that is not a URL at all. The check is here because the type
  // cannot say that — and it throws rather than skipping, which is what the
  // untyped version did anyway (get(null) built 'null' as a URL and threw).
  if (!embedUrl) throw new Error(`not a URL: ${url}`)
  // MAX_HTML is applied after .text(): the whole body is buffered into memory
  // before slicing. Matching existing behavior rather than introducing a
  // streaming reader just for this path.
  return (await (await get(embedUrl, 'text/html,*/*')).text()).slice(0, MAX_HTML)
}

// ---- Instagram carousels ------------------------------------------------
// A multi-photo ("sidecar") post renders only its FIRST slide as an <img> on
// the embed page. The rest of the slides are in the page's embedded
// `edge_sidecar_to_children` JSON blob, which reaches us double-escaped (it is
// a JSON string inside a JSON string inside HTML): a slide URL sits in the raw
// text as `display_url\":\"https:\\\/\\\/…`. Rather than try to locate and
// parse that whole blob — Meta reshapes the surrounding structure often — this
// scrapes the `display_url` values directly and unescapes each one.
const MAX_SLIDES = 20

// Undo the double escaping on one captured URL. Order matters: \uXXXX first, so
// `\u00253D` becomes `%3D` (and not a stray `%` next to an orphaned `3D`),
// then escaped slashes, then anything left over.
export function unescapeEmbedUrl(raw: string): string {
  return raw
    .replace(/\\+$/, '')
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\+\//g, '/')
    .replace(/\\+/g, '')
}

// Pure html → ordered slide URLs, empty for a single-image post (exported for
// tests; no network). The capture runs to the next bare `"` — a slide URL never
// contains one, since the quote that ends it is itself escaped — and document
// order is post order.
//
// Scoped to the text from `edge_sidecar_to_children` onward, because
// `display_url` is not unique to slides: the top-level media node carries one
// (the post cover, normally a duplicate of slide one) BEFORE the sidecar block,
// and the profile hover-card further down the page carries thumbnails of the
// account's OTHER posts. Anchoring past the sidecar key excludes the cover, and
// the hover-card images are plain `src=` attributes this pattern never matches.
export function parseInstagramCarousel(html: string): string[] {
  const at = html.indexOf('edge_sidecar_to_children')
  if (at === -1) return []
  const re = /display_url\\*"\s*:\s*\\*"([^"]+)/g
  re.lastIndex = at
  const out: string[] = []
  const seen = new Set<string>()
  for (let m = re.exec(html); m && out.length < MAX_SLIDES; m = re.exec(html)) {
    const url = unescapeEmbedUrl(m[1])
    if (!isSafeFetchUrl(url) || seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}

// Download every slide of a carousel post to data/uploads. Returns the file names
// in post order. One slide failing to download is survivable — a short deck
// beats no deck — but a slide that fails is dropped rather than left as a hole.
export async function fetchInstagramSlides(url: string, itemId: string): Promise<string[]> {
  const html = await fetchInstagramEmbed(url)
  const slides: string[] = []
  for (const [i, src] of parseInstagramCarousel(html).entries()) {
    try {
      const local = await saveThumb(new URL(src, url).href, `${itemId}-${i}`)
      if (local) slides.push(local.thumb)
    } catch {
      /* one unreachable slide shouldn't sink the rest of the deck */
    }
  }
  return slides
}
