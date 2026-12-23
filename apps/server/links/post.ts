// One Instagram or TikTok post, read through yt-dlp: caption, author, cover and,
// for Instagram, every slide. fetchLinkMeta in meta.ts hands every post URL
// here, and every TikTok short link, which is followed here too.
import { isInstagramPost, isTikTokPost, runYtDlp } from '../lib/ytdlp.ts'
import { get, isSafeFetchUrl, isTransient, saveThumb } from './fetch.ts'
import type { LinkMeta } from './meta.ts'

const MAX_SLIDES = 20

// yt-dlp describes someone else's post, so every field is read as unknown: one
// that moved or changed type reads as absent rather than landing in a note.
const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, key) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const picture = (v: unknown): string | null => {
  const url = str(field(v, 'thumbnail'))
  return url && isSafeFetchUrl(url) ? url : null
}

// Pure (exported for tests). The author is the handle, not the display name: it
// is what the importers store as `account`, and it lands there too, so anything
// that is not handle-shaped reads as absent. TikTok's handle is `uploader`
// (`channel` is the display name); Instagram's is `channel`.
export function readPost(json: unknown) {
  const handle = str(field(json, field(json, 'extractor_key') === 'TikTok' ? 'uploader' : 'channel'))
  // A carousel is a playlist of its pictures; a video among them gives its cover.
  const entries = field(json, 'entries')
  const slides = Array.isArray(entries) ? [...new Set(entries.map(picture).filter(url => url !== null))] : []
  return {
    caption: str(field(json, 'description')),
    author: handle && /^[\w.]{1,64}$/.test(handle) ? handle : null,
    // A carousel has no picture of its own.
    cover: picture(json) ?? slides[0] ?? null,
    slides: slides.slice(0, MAX_SLIDES),
  }
}

// Captions run to thousands of characters over many lines, and siteTitle
// becomes the card's provisional title.
function captionToMeta(caption: string): { siteTitle: string; siteText: string } {
  return { siteTitle: caption.split('\n')[0].slice(0, 120), siteText: caption.slice(0, 2000) }
}

// A bulk import can queue hundreds of these, and hammering either gets the IP
// blocked.
export const INSTAGRAM_GAP_MS = 15_000
const TIKTOK_GAP_MS = 4_000

// Pure, split out so it is testable without timers. last=0 (nothing asked yet
// this session) never waits.
export function nextFetchDelay(now: number, last: number, gapMs: number, jitter = 0): number {
  return Math.max(0, last + gapMs + jitter - now)
}

interface Clock {
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

// Module-level state: when each was last asked. Instagram fetches run on the job
// list's Instagram lane, one job at a time (core/jobs.ts), so they never race
// for it. TikTok runs in the web lane, four at a time, so each whole read takes
// its turn in a promise chain: chaining only the wait left four yt-dlp
// processes on TikTok at once.
const last = { Instagram: 0, TikTok: 0 }
let tiktokTurn: Promise<unknown> = Promise.resolve()

async function throttle(
  site: keyof typeof last,
  { now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }: Clock,
) {
  const [gap, jitter] = site === 'Instagram' ? [INSTAGRAM_GAP_MS, Math.random() * 2_000] : [TIKTOK_GAP_MS, 0]
  await sleep(nextFetchDelay(now(), last[site], gap, Math.floor(jitter)))
  last[site] = now()
}

// safeFetch follows each redirect itself, so this is the last address.
async function landing(url: string): Promise<string> {
  const res = await get(url, 'text/html,*/*')
  await res.body?.cancel()
  return res.url
}

// YtDlpFailed is the caller's: it says whether the job is tried again. A short
// link that lands on anything but a TikTok video resolves with the address it
// landed on, for meta.ts to read as a page: a photo, which yt-dlp cannot read,
// or somewhere off TikTok, which yt-dlp must never be pointed at.
export async function fetchPost(url: string, itemId: string, opts: Clock = {}): Promise<LinkMeta | string> {
  const site = isInstagramPost(url) ? 'Instagram' : 'TikTok'
  // Followed inside the turn, where it is one more TikTok page load: followed
  // before it, a bulk import of share-button links loaded TikTok four at once.
  const ask = async () => {
    await throttle(site, opts)
    // Nothing else reaches here: meta.ts sends only posts and short links.
    const post = site === 'Instagram' || isTikTokPost(url) ? url : await landing(url)
    return site === 'Instagram' || isTikTokPost(post) ? { json: await runYtDlp(post) } : post
  }
  const answer = site === 'TikTok' ? tiktokTurn.then(ask) : ask()
  // Caught: one post that fails must not fail every TikTok after it.
  if (site === 'TikTok') tiktokTurn = answer.catch(() => {})
  const read = await answer
  if (typeof read === 'string') return read
  const { caption, author, cover, slides } = readPost(read.json)
  // Instagram's siteTitle stays null. The caption's FIRST LINE is, for a real
  // Instagram caption, almost always the poster's username, not a title, and the
  // client prefers `note.siteTitle` over the LLM's generated `note.title` for
  // card display (mapNote in apps/web/data/api.ts). Leaving it unset lets a
  // real generated title through; the whole caption is still in siteText, so
  // classify() sees it. TikTok's first line is the post's own words, and stays.
  // No tagged location in siteText: yt-dlp carries none (owner's call, 2026-12-23).
  const text = caption ? captionToMeta(caption) : null
  const meta: LinkMeta = {
    siteTitle: (site === 'TikTok' && text?.siteTitle) || null,
    siteText: text?.siteText ?? null,
    siteName: site,
    thumb: null,
    author,
  }
  // As meta.ts's page read does: a 429 is not "no thumbnail".
  if (cover)
    Object.assign(meta, await saveThumb(cover, itemId).catch(e => ({ thumbSrc: isTransient(e) ? cover : null })))
  if (!isInstagramPost(url)) return meta
  meta.slides = []
  for (const [i, src] of slides.entries()) {
    // One slide failing is survivable, a short deck beats no deck. Its null stays:
    // dropped without a word, 8 failures of 10 read as a post of 2 and replaced
    // the stored deck.
    const local = await saveThumb(src, `${itemId}-${i}`).catch(() => null)
    meta.slides.push(local?.thumb ?? null)
  }
  return meta
}
