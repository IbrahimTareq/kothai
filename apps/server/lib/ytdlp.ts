// Reads one Instagram or TikTok post with yt-dlp.
//
// In lib/ because yt-dlp makes its own requests, which never pass ssrf.ts. Three
// things stand in for it: only a post's URL gets through the check below, it is
// spelled again from its parsed parts onto Instagram's or TikTok's own host, and
// yt-dlp may use only their extractors. Its generic one follows redirects
// anywhere, and l.instagram.com/p/x/?u=… is a link that redirects anywhere.
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'

export function isInstagramPost(url: string): boolean {
  try {
    const u = new URL(url)
    return /(^|\.)instagram\.com$/.test(u.hostname) && /^\/(p|reels?|tv)\//.test(u.pathname)
  } catch {
    return false
  }
}

// The id ends the path or a slash follows: `/video/1x` is not video 1.
const TIKTOK_VIDEO = /^\/(?:(@[^/]+)\/)?video\/(\d+)(?:\/|$)/

// Videos only: a /photo/ post is read as an ordinary page. Short links are read
// on these two hosts only, as yt-dlp's vm.tiktok extractor does.
export function isTikTokPost(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    if (!/(^|\.)tiktok\.com$/.test(hostname)) return false
    if (TIKTOK_VIDEO.test(pathname)) return true
    return /^v[mt]\.tiktok\.com$/.test(hostname) && /^\/[\w-]+\/?$/.test(pathname)
  } catch {
    return false
  }
}

// A post's URL as its extractor reads it: they know www.instagram.com and
// www.tiktok.com, and a TikTok video only with a user in its path (any does).
// Built from the parsed parts, never the typed text: `new URL` takes a backslash
// for a slash and Python does not, so `instagram.com\p\@127.0.0.1` passes the
// check, and yt-dlp would have read its host as 127.0.0.1. Anything that is not
// a post is returned unchanged.
export function postUrl(url: string): string {
  if (isInstagramPost(url)) return `https://www.instagram.com${new URL(url).pathname}`
  if (!isTikTokPost(url)) return url
  const { hostname, pathname } = new URL(url)
  const [, user = '@_', id] = TIKTOK_VIDEO.exec(pathname) ?? []
  return id ? `https://www.tiktok.com/${user}/video/${id}` : `https://${hostname}${pathname}`
}

const FAILURES = {
  refused: { transient: false, message: 'Not an Instagram or TikTok post.' },
  missing: { transient: false, message: 'yt-dlp is not installed, so Instagram and TikTok posts cannot be read.' },
  timeout: { transient: true, message: 'Instagram or TikTok took too long to answer.' },
  'too-big': { transient: false, message: "The post's details were too large to read." },
  blocked: { transient: true, message: 'Instagram or TikTok is refusing requests for now.' },
  gone: { transient: false, message: 'This post has been removed or made private.' },
  stale: { transient: false, message: "Kothai's post reader is out of date: update Kothai, then try again." },
  failed: { transient: true, message: 'Could not read this post.' },
}

type Reason = keyof typeof FAILURES

export class YtDlpFailed extends Error {
  reason: Reason
  // judge() in core/jobs.ts reads it: whether the job is tried again.
  transient: boolean
  constructor(reason: Reason) {
    super(FAILURES[reason].message)
    this.reason = reason
    this.transient = FAILURES[reason].transient
  }
}

// What yt-dlp's stderr says, first match first. The numbers need their word
// boundaries: a TikTok id is 19 digits and can hold 404 or 429. A private post
// is worded as a login ("registered users who follow", "do not have
// permission"), and a 503 says "Service Unavailable" of a post that is there.
const STDERR: [Reason, RegExp][] = [
  [
    'blocked',
    /IP address is blocked|rate.?limit|\b429\b|too many requests|login required|requiring login|\blog in\b|registered users(?! who follow)/i,
  ],
  [
    'gone',
    /(?<!service )unavailable|has been removed|not found|\b404\b|private|registered users who follow|do not have permission/i,
  ],
  // Instagram's answer for a post that needs a login, is gone, or is soft
  // blocked: none of them for sure, so tried again. It ends with yt-dlp's
  // bug-report sentence, which is why `stale` no longer reads that sentence:
  // yt-dlp adds it to many messages that are no breakage, and these posts said
  // "update Kothai" and were never tried again.
  ['failed', /empty media response/i],
  ['stale', /unable to extract|unsupported url/i],
]

function reasonFor(error: { code?: unknown; killed?: boolean }, stderr: string): Reason {
  if (error.code === 'ENOENT') return 'missing'
  // Before `killed`: passing the cap kills the child too.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'too-big'
  if (error.killed) return 'timeout'
  return STDERR.find(([, pattern]) => pattern.test(stderr))?.[0] ?? 'failed'
}

// Resolves with what `yt-dlp -J` printed, parsed and otherwise unchecked: it
// describes someone else's post, so the caller checks its shape. `bin` exists
// for tests.
export function runYtDlp(
  url: string,
  opts: { bin?: string; deadlineMs?: number; maxBytes?: number } = {},
): Promise<unknown> {
  if (!isInstagramPost(url) && !isTikTokPost(url)) return Promise.reject(new YtDlpFailed('refused'))
  const flags = [
    '-J',
    '--ignore-config',
    '--no-cache-dir',
    '--skip-download',
    '--no-warnings',
    '--socket-timeout',
    '20',
  ]
  // A photo has no video format, and without this yt-dlp exits 1 on every photo
  // post and photo carousel: "No video formats found!".
  flags.push('--ignore-no-formats-error')
  // Never the generic extractor: see the top of this file.
  flags.push('--use-extractors', 'Instagram,TikTok,vm.tiktok')
  return new Promise((resolve, reject) => {
    execFile(
      opts.bin ?? 'yt-dlp',
      [...flags, postUrl(url)],
      {
        timeout: opts.deadlineMs ?? 60_000,
        maxBuffer: opts.maxBytes ?? 5_000_000,
        killSignal: 'SIGKILL',
        // Only PATH, as in child.ts: the server's environment holds its
        // secrets, and what yt-dlp reads is untrusted.
        env: { PATH: process.env.PATH },
        cwd: tmpdir(),
      },
      (error, stdout, stderr) => {
        if (error) return reject(new YtDlpFailed(reasonFor(error, stderr)))
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(new YtDlpFailed('failed'))
        }
      },
    )
  })
}
