// Reads one Instagram or TikTok post with yt-dlp, and the sound of a YouTube
// video that has no captions.
//
// In lib/ because yt-dlp makes its own requests, which never pass ssrf.ts. Three
// things stand in for it: only a post's URL gets through the check below, it is
// spelled again from its parsed parts onto Instagram's or TikTok's own host, and
// yt-dlp may use only their extractors. Its generic one follows redirects
// anywhere, and l.instagram.com/p/x/?u=… is a link that redirects anywhere.
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

// Videos only: a /photo/ post is read as an ordinary page. Nor a vm./vt. short
// link: yt-dlp followed its redirect outside the SSRF guard, and one landing on
// a photo failed "No suitable extractor found". links/meta.ts follows it first.
export function isTikTokPost(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    return /(^|\.)tiktok\.com$/.test(hostname) && TIKTOK_VIDEO.test(pathname)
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
  const [, user = '@_', id] = TIKTOK_VIDEO.exec(new URL(url).pathname) ?? []
  return `https://www.tiktok.com/${user}/video/${id}`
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
  live: { transient: false, message: 'This post is a live stream, which Kothai does not read.' },
}

type Reason = keyof typeof FAILURES

export class YtDlpFailed extends Error {
  reason: Reason
  // judge() in core/jobs.ts reads it: whether the job is tried again.
  transient: boolean
  constructor(reason: Reason, message = FAILURES[reason].message) {
    super(message)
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
    /IP address is blocked|rate.?limit|\b429\b|too many requests|login required|requiring login|\blog in\b|sign in to confirm|registered users(?! who follow)/i,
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

// Runs still going, each by its process group and its folder. The group is
// yt-dlp's own, so Ctrl-C in `pnpm dev` no longer reaches it, and the folder
// went only when the run closed, which never happens once the server has
// exited: stopping Kothai left yt-dlp reading on and its folder behind. One
// hook for them all, as in child.ts, and synchronous: 'exit' cannot wait.
const live = new Map<number, string>()
process.on('exit', () => {
  for (const [pid, tmp] of live) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // The group is gone already.
    }
    rmSync(tmp, { recursive: true, force: true })
  }
})

// Resolves with what `yt-dlp -J` printed, parsed and otherwise unchecked: it
// describes someone else's post, so the caller checks its shape. `bin` exists
// for tests.
export async function runYtDlp(
  url: string,
  opts: { bin?: string; deadlineMs?: number; maxBytes?: number } = {},
): Promise<unknown> {
  if (!isInstagramPost(url) && !isTikTokPost(url)) throw new YtDlpFailed('refused')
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
  flags.push('--use-extractors', 'Instagram,TikTok')
  const stdout = await run([...flags, postUrl(url)], opts.bin, opts.deadlineMs ?? 60_000, opts.maxBytes ?? 5_000_000)
  try {
    return JSON.parse(stdout)
  } catch {
    throw new YtDlpFailed('failed')
  }
}

const TOO_BIG = "The post's video is too large to read."

// Downloads a post's video into `dir`, the smallest yt-dlp offers, and
// resolves with its path. The caller owns `dir` and removes it.
export async function downloadVideo(
  url: string,
  dir: string,
  opts: { bin?: string; deadlineMs?: number; maxBytes?: number } = {},
): Promise<string> {
  if (!isInstagramPost(url) && !isTikTokPost(url)) throw new YtDlpFailed('refused')
  // With video: the worst format can be audio alone, and the post then gave no
  // frames without a word. The `?` keeps a format that names no codec, as
  // Instagram's can.
  const flags = ['--use-extractors', 'Instagram,TikTok', '-f', 'worst[ext=mp4][vcodec!=?none]/worst[vcodec!=?none]']
  return download(postUrl(url), dir, 'video', flags, { maxBytes: 100_000_000, deadlineMs: 180_000, ...opts })
}

// Downloads a YouTube video's sound alone into `dir`, for one with no captions,
// and resolves with its path. The address is built here from the id, so nothing
// a page or a person typed reaches yt-dlp.
export async function downloadYouTubeAudio(
  id: string,
  dir: string,
  opts: { bin?: string; deadlineMs?: number; maxBytes?: number } = {},
): Promise<string> {
  if (!/^[\w-]{6,20}$/.test(id)) throw new YtDlpFailed('refused')
  // YouTube's player is JavaScript that has to be run for an address: node is
  // the one runtime sure to be here. M4A, which lib/audio.ts reads; it needs no
  // more than speech does.
  const flags = ['--use-extractors', 'Youtube', '--js-runtimes', 'node']
  flags.push('-f', 'worstaudio[ext=m4a][abr>=48]/bestaudio[ext=m4a]/worst[ext=mp4][acodec!=none]')
  const url = `https://www.youtube.com/watch?v=${id}`
  return download(url, dir, 'audio', flags, { maxBytes: 500_000_000, deadlineMs: 15 * 60_000, ...opts }).catch(
    (e: YtDlpFailed) => {
      throw new YtDlpFailed(e.reason, e.message.replace(/Instagram (?:or|and) TikTok/, 'YouTube'))
    },
  )
}

// One file from an address the caller has vouched for, `<name>.<ext>` in `dir`.
// `flags` must name the extractors: see the top of this file.
async function download(
  url: string,
  dir: string,
  name: string,
  flags: string[],
  opts: { bin?: string; deadlineMs: number; maxBytes: number },
): Promise<string> {
  const { maxBytes } = opts
  // No progress lines: they count against the output cap, and a long download
  // printed enough of them to be killed as too-big.
  const all = ['--ignore-config', '--no-cache-dir', '--no-warnings', '--no-progress', '--socket-timeout', '20']
  // One entry, said outright: --max-downloads 1 would stop after it with exit 101.
  all.push(...flags, '--no-playlist', '--playlist-items', '1')
  // yt-dlp runs ffmpeg itself to fix up a file or to fetch HLS, with none of the
  // guards in frames.ts, and the image holds ffmpeg now. These stop the fix-up,
  // ordinary HLS and live streams, which go to ffmpeg whatever the downloader.
  // SAMPLE-AES HLS can still reach ffmpeg inside yt-dlp: the size watch and the
  // deadline below are what bound that run.
  all.push('--fixup', 'never', '--downloader', 'native', '--match-filters', '!is_live')
  all.push('--max-filesize', String(maxBytes), '-o', join(dir, `${name}.%(ext)s`))
  // --max-filesize trusts the size the server announces, and only for a plain
  // download: one that announces none, or comes in HLS or DASH pieces, is
  // written whole. So the folder is measured while yt-dlp runs, and the run
  // killed once it passes the cap, before it fills the disk.
  let over = false
  let stdout: string
  try {
    stdout = await run([...all, url], opts.bin, opts.deadlineMs, 5_000_000, () => {
      over = sizeOf(dir) > maxBytes
      return over
    })
  } catch (e) {
    throw over ? new YtDlpFailed('too-big', TOO_BIG) : e
  }
  const written = readdirSync(dir).find(n => n.startsWith(`${name}.`))
  // Refusing an announced size, yt-dlp writes nothing and exits 0. As a plain
  // failure it was tried again, and refused again, for ever.
  if (!written && /File is larger than max-filesize/.test(stdout)) throw new YtDlpFailed('too-big', TOO_BIG)
  // As with the size: a live stream skipped by the filter is a clean exit.
  if (!written && /does not pass filter \(!is_live\)/.test(stdout)) throw new YtDlpFailed('live')
  if (!written) throw new YtDlpFailed('failed')
  const file = join(dir, written)
  // The last second's growth, which the watch did not see.
  if (statSync(file).size > maxBytes) {
    rmSync(file, { force: true })
    throw new YtDlpFailed('too-big', TOO_BIG)
  }
  return file
}

// Bytes in the files of `dir`. One can be renamed between the listing and its
// stat (a .part file finishing), and a throw here would be uncaught.
function sizeOf(dir: string): number {
  return readdirSync(dir).reduce((sum, n) => sum + (statSync(join(dir, n), { throwIfNoEntry: false })?.size ?? 0), 0)
}

// Resolves with what yt-dlp printed. Past `outCap` characters of either stream
// the run is killed as too-big: what it prints is about someone else's post.
// So is it once `over`, asked each second, says so.
function run(
  args: string[],
  bin: string | undefined,
  deadlineMs: number,
  outCap: number,
  over?: () => boolean,
): Promise<string> {
  // yt-dlp's Linux builds are one-file: a loader unpacks into $TMPDIR/_MEI…,
  // runs the real program as its child and deletes the folder once it exits.
  // Killing only the loader left that child running, reading Instagram outside
  // the throttle, and its folder behind. So the run gets a folder of its own,
  // removed whatever happens, and a process group of its own, killed whole.
  const tmp = mkdtempSync(join(tmpdir(), 'kothai-ytdlp-'))
  return new Promise((resolve, reject) => {
    const child = spawn(bin ?? 'yt-dlp', args, {
      detached: true,
      // Only PATH and the run's folder, as in child.ts: the server's
      // environment holds its secrets, and what yt-dlp reads is untrusted.
      env: { PATH: process.env.PATH, TMPDIR: tmp },
      cwd: tmp,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (child.pid) live.set(child.pid, tmp)
    const out = { stdout: '', stderr: '' }
    // The first reason wins: passing the cap kills the run too, and that is
    // not a timeout.
    let cut: Reason | null = null
    const kill = (reason: Reason) => {
      cut ??= reason
      // A negative pid is the group; 0 would be the server's own.
      if (child.pid)
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // The group is gone already.
        }
    }
    const timer = setTimeout(() => kill('timeout'), deadlineMs)
    const watch = over && setInterval(() => over() && kill('too-big'), 1_000)
    for (const name of ['stdout', 'stderr'] as const)
      child[name].setEncoding('utf8').on('data', (chunk: string) => {
        if (cut) return
        out[name] += chunk
        if (out[name].length > outCap) kill('too-big')
      })
    let settled = false
    const settle = (reason: Reason | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(watch)
      if (child.pid) live.delete(child.pid)
      rmSync(tmp, { recursive: true, force: true })
      if (reason) reject(new YtDlpFailed(reason))
      else resolve(out.stdout)
    }
    child.on('error', (e: NodeJS.ErrnoException) => settle(e.code === 'ENOENT' ? 'missing' : 'failed'))
    child.on('close', code => settle(cut ?? (code === 0 ? null : reasonFor(out.stderr))))
  })
}

function reasonFor(stderr: string): Reason {
  return STDERR.find(([, pattern]) => pattern.test(stderr))?.[0] ?? 'failed'
}
