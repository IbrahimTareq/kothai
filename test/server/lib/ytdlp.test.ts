// The yt-dlp runner: which URLs reach it, how it is run, and what its failures
// are called.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  downloadVideo,
  downloadYouTubeAudio,
  isInstagramPost,
  isTikTokPost,
  postUrl,
  runYtDlp,
  YtDlpFailed,
} from '../../../apps/server/lib/ytdlp.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-ytdlp-'))
const fixture = fileURLToPath(new URL('../../fixtures/fake-yt-dlp.ts', import.meta.url))
const REEL = 'https://www.instagram.com/reel/DEF456/'
let n = 0
let log = ''

const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
function fake(mode: string): string {
  const bin = join(dir, `yt-dlp-${++n}`)
  log = `${bin}.json`
  writeFileSync(bin, `#!/bin/sh\nexec ${[process.execPath, fixture, mode, log].map(quoted).join(' ')} "$@"\n`)
  chmodSync(bin, 0o755)
  return bin
}
const ran = () => existsSync(log)
const seen = () =>
  JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; env: string[]; pid: number; child: number; tmp: string }
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const args = () => seen().args

const failed = (reason: YtDlpFailed['reason'], transient: boolean) => (e: unknown) =>
  e instanceof YtDlpFailed && e.reason === reason && e.transient === transient
const says = (stderr: string, reason: YtDlpFailed['reason'], transient: boolean) =>
  assert.rejects(runYtDlp(REEL, { bin: fake(`err:${stderr}`) }), failed(reason, transient), stderr)

test('isInstagramPost: matches post/reel/tv URLs on instagram.com only', () => {
  assert.equal(isInstagramPost('https://www.instagram.com/reel/DEF456/'), true)
  assert.equal(isInstagramPost('https://instagram.com/p/ABC123/'), true)
  assert.equal(isInstagramPost('https://www.instagram.com/tv/XYZ/'), true)
  assert.equal(isInstagramPost('https://www.instagram.com/chefsteps/'), false) // profile
  assert.equal(isInstagramPost('https://evil.com/instagram.com/p/ABC/'), false)
  assert.equal(isInstagramPost('not a url'), false)
})

// A short link is followed by Kothai's own guarded fetch (links/meta.ts), never
// by yt-dlp: its redirect was trusted outside the guard, and one landing on a
// photo failed "No suitable extractor found".
test('isTikTokPost: videos only, not short links, photos, profiles or look-alikes', () => {
  for (const url of [
    'https://www.tiktok.com/@monmakesart/video/7325881953608158497',
    'https://tiktok.com/video/7325881953608158497',
  ])
    assert.equal(isTikTokPost(url), true, url)
  for (const url of [
    'https://vm.tiktok.com/ZMabc123/',
    'https://vt.tiktok.com/ZSabc123',
    'https://www.tiktok.com/@a/photo/1',
    'https://www.tiktok.com/@a',
    'https://vm.tiktok.com/',
    'https://vm.cdn.tiktok.com/ZMabc123',
    'https://www.tiktok.com/video/1x',
    'https://www.tiktok.com/@a/video/1x',
    'https://eviltiktok.com/video/1',
    'https://tiktok.com.evil.com/video/1',
    'not a url',
  ])
    assert.equal(isTikTokPost(url), false, url)
})

test('refuses anything that is not a post, without running yt-dlp', async () => {
  for (const url of [
    'https://example.com/a',
    'http://127.0.0.1/reel/x',
    'https://www.tiktok.com/@a/photo/1',
    'https://www.tiktok.com/video/1x',
    'https://vm.tiktok.com/ZMabc123/',
    'file:///etc/passwd',
  ]) {
    const bin = fake('ok')
    await assert.rejects(runYtDlp(url, { bin }), failed('refused', false), url)
    assert.equal(ran(), false, url)
  }
})

test('reads a reel', async () => assert.deepEqual(await runYtDlp(REEL, { bin: fake('ok') }), { id: 'x' }))

test('passes only the safe flags', async () => {
  await runYtDlp(REEL, { bin: fake('ok') })
  for (const flag of ['-J', '--ignore-config', '--no-cache-dir', '--skip-download']) assert.ok(args().includes(flag))
  assert.equal(args().at(-1), REEL)
})

// Without it yt-dlp exits 1 on every photo: "There is no video in this post"
// for one picture, "No video formats found!" for each picture of a carousel.
test('a post of photos is read, not refused for having no video', async () => {
  await runYtDlp(REEL, { bin: fake('ok') })
  assert.ok(args().includes('--ignore-no-formats-error'))
})

// Without the list, a link the site's extractor does not match falls to yt-dlp's
// generic one, which follows redirects anywhere.
test('yt-dlp may use only the Instagram and TikTok extractors', async () => {
  await runYtDlp(REEL, { bin: fake('ok') })
  assert.equal(args()[args().indexOf('--use-extractors') + 1], 'Instagram,TikTok')
})

// The URL check reads a backslash as a slash; Python does not, and reads the
// host of this one as 127.0.0.1.
test('yt-dlp is given the URL as it was checked, not as it was typed', async () => {
  await runYtDlp('https://www.instagram.com\\p\\@127.0.0.1/', { bin: fake('ok') })
  assert.equal(args().at(-1), 'https://www.instagram.com/p/@127.0.0.1/')
})

test('a block is transient', async () => {
  await says(
    'ERROR: [Instagram] x: Requested content is not available, rate-limit reached or login required',
    'blocked',
    true,
  )
  await says('ERROR: [TikTok] 1: Your IP address is blocked from accessing this post', 'blocked', true)
  await says('ERROR: [TikTok] 1: TikTok is requiring login for access to this content', 'blocked', true)
  await says('ERROR: [Instagram] x: This video is only available for registered users. Use --cookies', 'blocked', true)
})

test('a removed or private post is final', async () => {
  await says('ERROR: [Instagram] x: Video unavailable', 'gone', false)
  await says('ERROR: [TikTok] 1: Unable to download webpage: HTTP Error 404: Not Found', 'gone', false)
  await says('ERROR: [TikTok] 1: You do not have permission to view this post. Log into an account', 'gone', false)
  await says('ERROR: [Instagram] x: This content is only available for registered users who follow', 'gone', false)
})

// A TikTok id is 19 digits and can hold 404 or 429; a 503 says "Unavailable".
// Neither says the post is gone or that requests are refused.
test('digits in an id and a server that is down are not read as a verdict', async () => {
  await says('ERROR: [TikTok] 7404295123456789012: Video not available, status code 100', 'failed', true)
  await says('ERROR: [TikTok] 1: Unable to download webpage: HTTP Error 503: Service Unavailable', 'failed', true)
})

test('an extractor failure says update Kothai', async () => {
  const stderr =
    'ERROR: [TikTok] 1: Unable to extract universal data; please report this issue on https://github.com/yt-dlp/yt-dlp/issues'
  await assert.rejects(
    runYtDlp(REEL, { bin: fake(`err:${stderr}`) }),
    (e: unknown) => failed('stale', false)(e) && /update Kothai/.test((e as Error).message),
  )
})

// yt-dlp 2026.12.12's words for a post that needs a login, is gone, or is soft
// blocked. It ends with the bug-report sentence yt-dlp adds to many messages
// that are no breakage, and read as one, these posts said "update Kothai" and
// were never tried again.
test('an empty answer from Instagram is tried again, not blamed on Kothai', async () => {
  await says(
    'ERROR: [Instagram] DEF456: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Otherwise, if the post is accessible in browser without being logged-in, please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U',
    'failed',
    true,
  )
  await says(
    'ERROR: [TikTok] 1: Something new went wrong; please report this issue on https://github.com/yt-dlp/yt-dlp/issues',
    'failed',
    true,
  )
})

test('output that is not JSON is a failure', async () => {
  await assert.rejects(runYtDlp(REEL, { bin: fake('garbage') }), failed('failed', true))
})

test('a missing binary is named', async () => {
  await assert.rejects(
    runYtDlp(REEL, { bin: '/nonexistent/yt-dlp' }),
    (e: unknown) => failed('missing', false)(e) && /yt-dlp/.test((e as Error).message),
  )
})

// A deadline long enough for the fake to start and write its log on a loaded
// machine: at 500 ms and at 1 s it was sometimes killed first, and reading its
// log failed ENOENT. It sleeps 10 s, so a kill still shows well inside that.
const KILL_AT = 3_000

test('a hung yt-dlp is killed at the deadline', async () => {
  const started = Date.now()
  await assert.rejects(runYtDlp(REEL, { bin: fake('sleep'), deadlineMs: KILL_AT }), failed('timeout', true))
  assert.ok(Date.now() - started < KILL_AT + 2_000)
  assert.throws(() => process.kill(seen().pid, 0), /ESRCH/)
})

test('output past the cap is refused', async () => {
  await assert.rejects(runYtDlp(REEL, { bin: fake('huge') }), failed('too-big', false))
})

// yt-dlp's Linux builds are one-file: a loader unpacks into TMPDIR and runs the
// real program as its child. Killing only the loader left the child reading
// Instagram outside the throttle, and Node, PID 1 in the image, never reaped it.
test('a kill at the deadline takes yt-dlp and every process it started', async () => {
  await assert.rejects(runYtDlp(REEL, { bin: fake('fork'), deadlineMs: KILL_AT }), failed('timeout', true))
  const { pid, child } = seen()
  assert.ok(child > 0)
  await new Promise(r => setTimeout(r, 100))
  assert.deepEqual([alive(pid), alive(child)], [false, false])
})

// The folder the loader unpacks into is its own to delete, and a killed loader
// never does.
test('each run has a folder of its own, gone when it ends', async () => {
  await runYtDlp(REEL, { bin: fake('ok') })
  const { tmp } = seen()
  assert.ok(tmp && tmp !== tmpdir())
  assert.equal(existsSync(tmp), false)
  await assert.rejects(runYtDlp(REEL, { bin: fake('fork'), deadlineMs: KILL_AT }), failed('timeout', true))
  assert.equal(existsSync(seen().tmp), false)
  await assert.rejects(runYtDlp(REEL, { bin: fake('huge') }), failed('too-big', false))
  assert.equal(existsSync(seen().tmp), false)
})

// yt-dlp runs in a group of its own, so Ctrl-C in `pnpm dev` no longer reaches
// it, and its folder was removed only when it closed, which it never did once
// the server had exited: stopping Kothai left both behind.
test('a run still going when the server exits is killed, and its folder removed', async () => {
  const bin = fake('fork')
  const runner = fileURLToPath(new URL('../../../apps/server/lib/ytdlp.ts', import.meta.url))
  const server = `
    const { existsSync } = await import('node:fs')
    const { runYtDlp } = await import(${JSON.stringify(runner)})
    runYtDlp(${JSON.stringify(REEL)}, { bin: ${JSON.stringify(bin)} }).catch(() => {})
    while (!existsSync(${JSON.stringify(log)})) await new Promise(r => setTimeout(r, 20))
    await new Promise(r => setTimeout(r, 100))
    process.exit(0)`
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', server])
  const { pid, child, tmp } = seen()
  assert.ok(child > 0)
  await new Promise(r => setTimeout(r, 100))
  assert.deepEqual([alive(pid), alive(child), existsSync(tmp)], [false, false, false])
})

test('the server environment is not passed on', async () => {
  process.env.KOTHAI_CANARY_KEY = 'secret'
  await runYtDlp(REEL, { bin: fake('ok') })
  delete process.env.KOTHAI_CANARY_KEY
  // Besides PATH and the run's own TMPDIR: what sh and macOS add on their own.
  const added = ['PATH', 'TMPDIR', 'PWD', 'OLDPWD', 'SHLVL', '_', '__CF_USER_TEXT_ENCODING']
  assert.ok(seen().env.includes('PATH'))
  assert.deepEqual(
    seen().env.filter(k => !added.includes(k)),
    [],
  )
})

test('downloadVideo passes -f worst with video, --max-filesize and -o inside dir, and never --skip-download', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  assert.equal(await downloadVideo(REEL, into, { bin: fake('write:10'), maxBytes: 1000 }), join(into, 'video.mp4'))
  // An audio-only format can be the worst there is: the post then gave no frames
  // and nothing said why. `?` keeps a format that names no codec, as Instagram's
  // can, which a bare !=none would drop.
  assert.equal(args()[args().indexOf('-f') + 1], 'worst[ext=mp4][vcodec!=?none]/worst[vcodec!=?none]')
  assert.equal(args()[args().indexOf('--max-filesize') + 1], '1000')
  assert.equal(args()[args().indexOf('-o') + 1], join(into, 'video.%(ext)s'))
  assert.equal(args()[args().indexOf('--use-extractors') + 1], 'Instagram,TikTok')
  assert.ok(!args().includes('--skip-download'))
  assert.ok(args().includes('--no-progress'))
  assert.equal(args()[args().indexOf('--playlist-items') + 1], '1')
  assert.equal(args().at(-1), REEL)
})

// yt-dlp runs ffmpeg itself to fix up a file, fetch HLS or record a live
// stream, with none of the guards in frames.ts, and the image holds ffmpeg.
test('downloadVideo keeps yt-dlp from running ffmpeg', async () => {
  await downloadVideo(REEL, mkdtempSync(join(dir, 'video-')), { bin: fake('write:10') })
  assert.equal(args()[args().indexOf('--fixup') + 1], 'never')
  assert.equal(args()[args().indexOf('--downloader') + 1], 'native')
  // The native downloader hands a live stream to ffmpeg all the same.
  assert.equal(args()[args().indexOf('--match-filters') + 1], '!is_live')
})

// yt-dlp skips it, writes nothing and exits 0: as a plain failure it was tried
// again for as long as it streamed.
test('a live stream is skipped, and not tried again', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(downloadVideo(REEL, into, { bin: fake('live') }), failed('live', false))
})

// A download that announces no size, or comes in pieces, passes --max-filesize
// and was written whole until the deadline.
test('a download growing past maxBytes is killed as too-big, long before its deadline', async () => {
  const started = Date.now()
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(
    downloadVideo(REEL, into, { bin: fake('flood'), maxBytes: 1_000_000, deadlineMs: 20_000 }),
    (e: unknown) => failed('too-big', false)(e) && /video is too large/.test((e as Error).message),
  )
  assert.ok(Date.now() - started < 5_000)
  const { pid } = seen()
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise(r => setTimeout(r, 50))
  assert.equal(alive(pid), false)
})

// yt-dlp's own refusal exits 0 and writes nothing: as a plain failure it was
// tried again, and refused again, for ever.
test('a video whose announced size is over the cap is too-big, not tried again', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(
    downloadVideo(REEL, into, { bin: fake('announced-too-big'), maxBytes: 1000 }),
    failed('too-big', false),
  )
})

// --max-filesize trusts the size the server announces, and a file that
// announces none is downloaded whole.
test('a video over maxBytes is refused as too-big even when yt-dlp wrote it', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(
    downloadVideo(REEL, into, { bin: fake('write:2000'), maxBytes: 1000 }),
    (e: unknown) => failed('too-big', false)(e) && /video is too large/.test((e as Error).message),
  )
  assert.deepEqual(readdirSync(into), [])
})

test('a clean exit that wrote no video is a failure', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(downloadVideo(REEL, into, { bin: fake('ok') }), failed('failed', true))
})

test('downloadVideo kills the run at its deadline', async () => {
  const started = Date.now()
  const into = mkdtempSync(join(dir, 'video-'))
  await assert.rejects(downloadVideo(REEL, into, { bin: fake('fork'), deadlineMs: KILL_AT }), failed('timeout', true))
  assert.ok(Date.now() - started < KILL_AT + 2_000)
  const { pid, child, tmp } = seen()
  await new Promise(r => setTimeout(r, 100))
  assert.deepEqual([alive(pid), alive(child), existsSync(tmp)], [false, false, false])
})

test('downloadVideo refuses anything but a post URL', async () => {
  const into = mkdtempSync(join(dir, 'video-'))
  for (const url of ['https://example.com/a.mp4', 'https://vm.tiktok.com/ZMabc123/', 'file:///etc/passwd']) {
    const bin = fake('write:10')
    await assert.rejects(downloadVideo(url, into, { bin }), failed('refused', false), url)
    assert.equal(ran(), false, url)
  }
})

// yt-dlp's extractors know only these hosts and shapes.
test('postUrl spells a post the way its extractor reads it', () => {
  for (const [url, want] of [
    ['https://www.tiktok.com/video/7325881953608158497', 'https://www.tiktok.com/@_/video/7325881953608158497'],
    ['https://www.tiktok.com/@monmakesart/video/1', 'https://www.tiktok.com/@monmakesart/video/1'],
    ['https://tiktok.com/@a/video/1', 'https://www.tiktok.com/@a/video/1'],
    ['http://m.tiktok.com/@a/video/1/?q=1', 'https://www.tiktok.com/@a/video/1'],
    ['http://vm.tiktok.com:8080/ZMabc123/', 'http://vm.tiktok.com:8080/ZMabc123/'],
    ['https://foo.instagram.com/p/abc/', 'https://www.instagram.com/p/abc/'],
    ['https://l.instagram.com/p/abc/?u=https://example.com', 'https://www.instagram.com/p/abc/'],
    ['https://instagram.com/reel/DEF456/?igsh=x', 'https://www.instagram.com/reel/DEF456/'],
    [REEL, REEL],
    ['https://example.com/a?b', 'https://example.com/a?b'],
  ])
    assert.equal(postUrl(url as string), want, url)
})

// ---- a YouTube video's audio ------------------------------------------------------

test('downloadYouTubeAudio builds the address from the id, and keeps every guard downloadVideo has', async () => {
  const into = mkdtempSync(join(dir, 'audio-'))
  const file = await downloadYouTubeAudio('dQw4w9WgXcQ', into, { bin: fake('write:10'), maxBytes: 1000 })
  assert.equal(file, join(into, 'audio.mp4'))
  const after = (flag: string) => args()[args().indexOf(flag) + 1]
  assert.equal(args().at(-1), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  assert.equal(after('--use-extractors'), 'Youtube')
  // YouTube's player has to be run to get an address, and node is here already.
  assert.equal(after('--js-runtimes'), 'node')
  assert.equal(after('--max-filesize'), '1000')
  assert.equal(after('--fixup'), 'never')
  assert.equal(after('--downloader'), 'native')
  assert.equal(after('--match-filters'), '!is_live')
  assert.equal(after('--playlist-items'), '1')
  for (const flag of ['--ignore-config', '--no-cache-dir', '--no-playlist', '--no-progress'])
    assert.ok(args().includes(flag))
  assert.match(after('-f'), /ext=m4a/, 'what lib/audio.ts can read')
})

test('downloadYouTubeAudio refuses anything but an id', async () => {
  for (const id of ['', '../../etc', 'a b', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '--exec=x', 'x@127.0.0.1']) {
    const bin = fake('ok')
    await assert.rejects(downloadYouTubeAudio(id, dir, { bin }), failed('refused', false), id)
    assert.equal(ran(), false, id)
  }
})

test('downloadYouTubeAudio kills a run past its size, and names YouTube when it is refused', async () => {
  const into = mkdtempSync(join(dir, 'audio-'))
  await assert.rejects(
    downloadYouTubeAudio('dQw4w9WgXcQ', into, { bin: fake('flood'), maxBytes: 1_000_000 }),
    failed('too-big', false),
  )
  const said = 'ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot.'
  await assert.rejects(
    downloadYouTubeAudio('dQw4w9WgXcQ', into, { bin: fake(`err:${said}`) }),
    (e: unknown) => failed('blocked', true)(e) && /^YouTube is refusing/.test((e as Error).message),
  )
})
