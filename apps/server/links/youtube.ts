// A saved YouTube video's id and its transcript.
import {
  fetchTranscript,
  YoutubeTranscriptDisabledError,
  YoutubeTranscriptNotAvailableError,
  YoutubeTranscriptNotAvailableLanguageError,
  YoutubeTranscriptVideoUnavailableError,
} from 'youtube-transcript'
import type { TranscriptResponse } from 'youtube-transcript'
import { isSafeFetchUrl } from './fetch.ts'

const MAX_CAPTIONS = 8000 // chars of a transcript kept per item

// A saved YouTube video has almost no retrievable text: oEmbed gives a title
// and a channel name, and the watch page's og:description is a truncated
// stub. The transcript is the actual content — and YouTube already publishes
// one for most videos, so it costs a single request with no download and no
// speech-to-text anywhere in the picture.
//
// youtube-transcript is the second (and last) deliberate exception to the
// dependency-free house rule. What it transfers is upkeep, not code: it
// tracks how YouTube's caption endpoint is reached, which Google reshapes
// periodically. Vetted at 1.3.1: MIT, ZERO dependencies, 64 KB, ESM with a
// real exports map, node >= 18 — so the image gains a rounding error.
// youtubei.js was the alternative and was rejected: 16 MB unpacked and three
// transitive dependencies, for a full InnerTube client when all that is
// needed here is one endpoint.
//
// The video id is extracted and validated HERE, before the package is called,
// so it never sees an arbitrary user-supplied URL — its requests go to
// youtube.com and nowhere else. (It fetches with global fetch, outside
// safeFetch; constraining the input to a validated video id is what keeps
// that acceptable.)

// Pure: url → the 11-ish-char video id, or null for anything that isn't a
// YouTube video URL (exported for tests; no network).
export function youtubeVideoId(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (!isSafeFetchUrl(url)) return null
  const id = (v: string | null): string | null => (/^[\w-]{6,20}$/.test(v || '') ? v : null)
  const host = u.hostname.replace(/^(www|m)\./, '')
  if (host === 'youtu.be') return id(u.pathname.slice(1).split('/')[0])
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    if (u.pathname === '/watch') return id(u.searchParams.get('v'))
    // /shorts/, /embed/, /live/ and the legacy /v/ all carry the id inline.
    const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)
    if (m) return id(m[1])
  }
  return null
}

// Pure: transcript segments → one block of prose (exported for tests).
// Segments arrive as one short phrase per caption cue, so they are joined
// with spaces rather than newlines — the result is read as text by classify
// and embedText, not displayed.
//
// Capped at MAX_CAPTIONS, the length every article body was once cut to. Worth
// knowing: embed providers clip their input at 4000 chars, so only roughly the
// first half of a long transcript reaches the embedding. That is deliberate
// rather than a bug to fix here — chunking a note into multiple vectors is
// explicitly out of scope — and the full 8000 is still searched, in passages.
export function joinCaptions(
  segments: readonly (TranscriptResponse | null | undefined)[] | null | undefined,
): string | null {
  const text = (segments || [])
    .map(s => (s?.text || '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text ? text.slice(0, MAX_CAPTIONS) : null
}

// Errors that mean this video will NEVER have captions, as opposed to "not
// right now". The distinction is what the caller's idempotency marker turns
// on: a permanent answer is worth recording so the video is never asked
// about again, while a rate-limit or a network blip must stay retryable —
// the same false-positive-vs-false-negative call made everywhere a step
// decides whether it is done, resolved the same way.
const PERMANENT_CAPTION_ERRORS = [
  YoutubeTranscriptDisabledError,
  YoutubeTranscriptNotAvailableError,
  YoutubeTranscriptNotAvailableLanguageError,
  YoutubeTranscriptVideoUnavailableError,
]

// English is asked for FIRST, with a fall back to whatever the video has.
// Without the preference the package takes captionTracks[0], which is
// whatever order YouTube happened to return — a real video in this library
// came back with its Arabic track, so the note's article, its tags and its
// embedding were all built from a translation while every question about it
// would be asked in English. A missing English track is not a failure, so the
// fallback keeps whatever does exist: a transcript in the wrong language
// still beats none.
const CAPTION_LANG = 'en'

// Returns { text, done }. `text` is null whenever there is nothing to store —
// absence of captions is a normal outcome for a YouTube video, not a failure,
// so this never throws. `done` says whether the answer is final.
export async function fetchYouTubeCaptions(url: string): Promise<{ text: string | null; done: boolean }> {
  const id = youtubeVideoId(url)
  if (!id) return { text: null, done: false }
  try {
    let segments: TranscriptResponse[]
    try {
      segments = await fetchTranscript(id, { lang: CAPTION_LANG })
    } catch (e) {
      // "no English track" specifically — any other failure is the real one
      // and must not be masked by a second attempt.
      if (!(e instanceof YoutubeTranscriptNotAvailableLanguageError)) throw e
      segments = await fetchTranscript(id)
    }
    return { text: joinCaptions(segments), done: true }
  } catch (e) {
    const permanent = PERMANENT_CAPTION_ERRORS.some(E => e instanceof E)
    if (!permanent)
      console.warn('[meta] youtube captions unavailable for', url, '-', e instanceof Error ? e.message : e)
    return { text: null, done: permanent }
  }
}
