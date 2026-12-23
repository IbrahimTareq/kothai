// Reads one Instagram or TikTok post with yt-dlp.
//
// In lib/ because yt-dlp makes its own requests, which never pass ssrf.ts: the
// URL check here is the only thing between a saved link and whatever address
// yt-dlp would otherwise fetch.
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

// Videos only: a /photo/ post is read as an ordinary page.
export function isTikTokPost(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    if (!/(^|\.)tiktok\.com$/.test(hostname)) return false
    if (/^\/(@[^/]+\/)?video\/\d+/.test(pathname)) return true
    return /^v[mt]\./.test(hostname) && /^\/[\w-]+\/?$/.test(pathname)
  } catch {
    return false
  }
}

// yt-dlp knows a TikTok video only with a user in its path, and any user does.
export function postUrl(url: string): string {
  if (!isTikTokPost(url)) return url
  const id = /^\/video\/(\d+)/.exec(new URL(url).pathname)?.[1]
  return id ? `https://www.tiktok.com/@_/video/${id}` : url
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
  ['stale', /unable to extract|unsupported url|please report this issue/i],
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
  // The URL as the check read it, not as it was typed. `new URL` takes a
  // backslash for a slash and Python does not: `instagram.com\p\@127.0.0.1`
  // passes above, and yt-dlp would have read its host as 127.0.0.1.
  const target = new URL(postUrl(url)).href
  return new Promise((resolve, reject) => {
    execFile(
      opts.bin ?? 'yt-dlp',
      [...flags, target],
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
