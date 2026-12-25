// The audio of a saved episode: whether a link is one, and where it plays from.
// Nothing is downloaded here but a page's feed.
import { fileURLToPath } from 'node:url'
import { type ChildFailed, runChild } from '../lib/child.ts'
import { readCapped } from '../lib/ssrf.ts'
import { notesText } from './entities.ts'
import { get } from './fetch.ts'
import { metaTag, openingTags } from './walls.ts'
import { youtubeVideoId } from '@kothai/api/youtube'

export interface Audio {
  url: string // always https: it is played on a page that is
  seconds: number | null
  notes: string | null // the show notes, as plain text
}

// What to tell the person of a link whose audio nobody else may have, or null.
export const whyNoAudio = (url: string): string | null =>
  /^https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:episode|show)\//i.test(url)
    ? "Spotify doesn't let other apps read its episodes. Share it from Apple Podcasts or the show's site."
    : null

// …/podcast/<name>/id<show>?i=<episode>. Without the ?i= it is a whole show.
function appleIds(url: string): { show: string; episode: number } | null {
  const u = URL.parse(url)
  const show = u?.hostname === 'podcasts.apple.com' && /\/id(\d+)\/?$/.exec(u.pathname)?.[1]
  const episode = Number(u?.searchParams.get('i'))
  return show && episode ? { show, episode } : null
}
export const isAppleEpisode = (url: string): boolean => appleIds(url) !== null

const MAX_FEED = 10 * 1024 * 1024 // a daily show's ten years of notes is about this
const MAX_LOOKUP = 5 * 1024 * 1024 // 200 episodes, notes included

// Null when the link is no episode, or its audio is nowhere to be found. Throws
// when a place that would know did not answer. In order, the first that has it:
// the link itself, Apple's lookup, the page's og:audio, its player, its feed.
//
// `article`: the page also holds one, as nearly every show's own page does (show
// notes are longer than the 200 characters that make an article). Then its
// player is passed over: on a news story it is "listen to this article", and on
// 99% Invisible's pages the first one asks for a donation.
export async function findAudio(
  url: string,
  page: { html: string; contentType: string; title: string | null; article: boolean },
): Promise<Audio | null> {
  if (page.contentType.startsWith('audio/')) return playable(url, url)
  if (youtubeVideoId(url) || whyNoAudio(url)) return null
  const apple = appleIds(url)
  if (apple) return onApple(apple, { title: page.title, url })
  const said = playable(metaTag(page.html, 'og:audio'), url)
  if (said) return said
  const player = page.article ? null : playable(playerSrc(page.html), url)
  if (player) return player
  const feed = feedOf(page.html, url)
  return feed ? inFeed(feed, { title: page.title, url }) : null
}

function playable(src: string | null, base: string): Audio | null {
  const url = src ? URL.parse(src, base) : null
  if (!url || !/^https?:$/.test(url.protocol)) return null
  url.protocol = 'https:'
  return { url: url.href, seconds: null, notes: null }
}

const attribute = (tag: string, name: string): string | null =>
  new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1].replaceAll('&amp;', '&') ?? null

// A show's page has one. Each is searched for its end, so a page of 140,000 with
// none held the whole server for 20 s (final review of this work).
const PLAYERS = 10

// The first <audio>'s own address, or that of the first <source> inside it.
function playerSrc(html: string): string | null {
  const lower = html.toLowerCase()
  let seen = 0
  for (const { tag, end } of openingTags(html, 'audio')) {
    if (++seen > PLAYERS) return null
    const src = attribute(tag, 'src')
    if (src) return src
    const close = lower.indexOf('</audio', end)
    for (const source of openingTags(html.slice(end, close === -1 ? end : close), 'source')) {
      const inner = attribute(source.tag, 'src')
      if (inner) return inner
    }
  }
  return null
}

function feedOf(html: string, base: string): string | null {
  for (const { tag } of openingTags(html, 'link'))
    if (/application\/rss\+xml/i.test(tag)) return playable(attribute(tag, 'href'), base)?.url ?? null
  return null
}

// Apple's public lookup answers for a show, with its newest 200 episodes, and
// not for an episode's id (tried 2026-12-25). An older one is in the show's feed.
async function onApple(ids: { show: string; episode: number }, page: { title: string | null; url: string }) {
  const lookup = `https://itunes.apple.com/lookup?id=${ids.show}&entity=podcastEpisode&limit=200`
  const body: unknown = JSON.parse(await readCapped(await get(lookup, 'application/json'), MAX_LOOKUP))
  const results = typeof body === 'object' && body !== null && 'results' in body ? body.results : null
  const rows: Record<string, unknown>[] = Array.isArray(results) ? results.filter(r => r && typeof r === 'object') : []
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const row = rows.find(r => r.trackId === ids.episode)
  const audio = playable(str(row?.episodeUrl), page.url)
  if (audio && row) {
    const { trackTimeMillis: ms, description } = row
    const seconds = typeof ms === 'number' && ms > 0 ? Math.round(ms / 1000) : null
    return { ...audio, seconds, notes: notesText(str(description) ?? '') || null }
  }
  const feed = playable(str(rows.find(r => r.feedUrl)?.feedUrl), page.url)
  return feed && inFeed(feed.url, page)
}

const inFeed = async (feed: string, page: { title: string | null; url: string }) =>
  episodeInFeed(await readCapped(await get(feed, 'application/rss+xml,*/*'), MAX_FEED), page)

const FEED_LIMITS = { deadlineMs: 15_000, rssMb: 256, heapMb: 192 }

// The feed's episode for this page, read in a child process the server can kill
// (child.ts says why). Its answer crosses a process boundary from code reading
// untrusted input, so it is checked. `limits` exists for tests only.
export async function episodeInFeed(
  xml: string,
  page: { title: string | null; url: string },
  opts: { limits?: Partial<typeof FEED_LIMITS> } = {},
): Promise<Audio | null> {
  const got = await runChild(fileURLToPath(new URL('../lib/feed-child.ts', import.meta.url)), {
    input: { xml, ...page },
    limits: { ...FEED_LIMITS, ...opts.limits },
  }).catch((e: ChildFailed) => {
    console.error(`[podcast] could not read the feed for ${new URL(page.url).host}: ${e.reason}`)
    return null
  })
  const { url, seconds, notes } = (got ?? {}) as Record<string, unknown>
  const audio = playable(typeof url === 'string' ? url : null, page.url)
  return (
    audio && {
      ...audio,
      seconds: typeof seconds === 'number' && seconds > 0 ? seconds : null,
      notes: typeof notes === 'string' && notes ? notes : null,
    }
  )
}
