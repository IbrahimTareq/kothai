// One Instagram or TikTok post, read through yt-dlp: caption, author, cover and,
// for Instagram, every slide. fetchLinkMeta in meta.ts hands every post URL
// here, and every TikTok short link, which is followed here too.
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { FramesFailed, probeDuration, pullFrames } from '../lib/frames.ts'
import { downloadVideo, isInstagramPost, isTikTokPost, runYtDlp, YtDlpFailed } from '../lib/ytdlp.ts'
import { clearFrames, framesDir } from '../understand/frames.ts'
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

// A single video's frames, into framesDir as f-<ms>.jpg, and how many. The
// video is fetched into a folder beside them and removed with it: only the
// frames wait for extract. A carousel has entries; a photo has no formats.
async function saveFrames(url: string, itemId: string, json: unknown): Promise<number> {
  const listed = field(json, 'duration')
  const known = typeof listed === 'number' && listed > 0 && Number.isFinite(listed)
  const formats = field(json, 'formats')
  // Not the duration alone: yt-dlp 2026.12.12 gives an Instagram reel none, and
  // when it was required no reel got frames. Its formats still say it is a video.
  if (field(json, 'entries') != null || !(known || (Array.isArray(formats) && formats.length > 0))) return 0
  await clearFrames(itemId)
  const into = framesDir(itemId)
  mkdirSync(path.dirname(into), { recursive: true })
  const tmp = mkdtempSync(path.join(path.dirname(into), 'tmp-'))
  try {
    const video = await downloadVideo(url, tmp)
    // The listed duration saves a process; without one, the file says.
    const duration = known ? listed : await probeDuration(video)
    // ffmpeg numbers its frames f-01, f-02…; the name carries the time instead.
    const frames = await pullFrames(video, tmp, duration)
    mkdirSync(into)
    for (const { file, at } of frames)
      renameSync(file, path.join(into, `f-${String(Math.round(at * 1000)).padStart(5, '0')}.jpg`))
    return frames.length
  } catch (e) {
    // The spec's "if it got the metadata but not the video, extract runs on
    // caption and pictures": a post too big, gone between the two runs, or
    // with a video ffmpeg or ffprobe cannot read still has its caption and
    // cover, and failing the fetch would lose those too. A missing ffmpeg or
    // ffprobe is no such post: it fails every video, and says so.
    if (
      !(e instanceof YtDlpFailed || e instanceof FramesFailed) ||
      (e instanceof FramesFailed && e.reason === 'missing')
    )
      throw e
    console.warn(`[fetch] no frames for ${new URL(url).host}: ${e.message}`)
    return 0
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

// YtDlpFailed is the caller's: it says whether the job is tried again. A short
// link that lands on anything but a TikTok video resolves with the address it
// landed on, for meta.ts to read as a page: a photo, which yt-dlp cannot read,
// or somewhere off TikTok, which yt-dlp must never be pointed at.
//
// `video`: an extract will read this post's frames, so a video is downloaded
// in the same turn. Asked in a turn of its own, it would be a second request to
// the site outside the gap.
export async function fetchPost(
  url: string,
  itemId: string,
  opts: Clock & { video?: boolean } = {},
): Promise<LinkMeta | string> {
  const site = isInstagramPost(url) ? 'Instagram' : 'TikTok'
  // Followed inside the turn, where it is one more TikTok page load: followed
  // before it, a bulk import of share-button links loaded TikTok four at once.
  const ask = async () => {
    await throttle(site, opts)
    // Nothing else reaches here: meta.ts sends only posts and short links.
    const post = site === 'Instagram' || isTikTokPost(url) ? url : await landing(url)
    if (site === 'TikTok' && !isTikTokPost(post)) return post
    const json = await runYtDlp(post)
    if (!opts.video) return { json, frames: 0 }
    // The gap is from a turn's last request, and the download is a later one:
    // counted from the first, a download over 15 s let the next post's request
    // follow it at once.
    try {
      return { json, frames: await saveFrames(post, itemId, json) }
    } finally {
      last[site] = (opts.now ?? Date.now)()
    }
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
    frames: read.frames,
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
