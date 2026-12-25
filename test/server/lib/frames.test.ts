// Frames from a video someone else posted: which files ffmpeg may open, how it
// is run, and what its failures are called.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { FramesFailed, frameTimes, probeDuration, pullFrames } from '../../../apps/server/lib/frames.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-frames-'))
const fixture = fileURLToPath(new URL('../../fixtures/fake-ffmpeg.ts', import.meta.url))
let n = 0
let log = ''

const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
function fake(mode: string): string {
  const bin = join(dir, `ffmpeg-${++n}`)
  log = `${bin}.json`
  writeFileSync(bin, `#!/bin/sh\nexec ${[process.execPath, fixture, mode, log].map(quoted).join(' ')} "$@"\n`)
  chmodSync(bin, 0o755)
  return bin
}
const ran = () => existsSync(log)
const seen = () => JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; env: string[]; pid: number }
const args = () => seen().args
const after = (flag: string) => args()[args().indexOf(flag) + 1]
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
function video(name: string, body = ''): string {
  const file = join(mkdtempSync(join(dir, 'in-')), name)
  writeFileSync(file, body)
  return file
}
const out = () => mkdtempSync(join(dir, 'out-'))
const failed = (reason: FramesFailed['reason']) => (e: unknown) =>
  e instanceof FramesFailed && e.reason === reason && e.transient === false

test('frameTimes: one frame each 2 s, at least 3 and at most 24, to a tenth of a second', () => {
  assert.deepEqual(frameTimes(1), [0, 0.3, 0.7])
  assert.deepEqual(frameTimes(10), [0, 2, 4, 6, 8])
  const long = frameTimes(300)
  assert.equal(long.length, 24)
  assert.equal(long.at(-1), 287.5)
})

test('pullFrames passes the plain-video demuxer, file-only protocols, 512 px and the frame cap', async () => {
  const into = out()
  const clip = video('video.mp4')
  const frames = await pullFrames(clip, into, 10, { bin: fake('ok') })
  assert.equal(after('-protocol_whitelist'), 'file')
  assert.equal(after('-f'), 'mov,mp4,m4a,3gp,3g2,mj2')
  assert.equal(after('-i'), clip)
  assert.match(after('-vf'), /scale=512:-2/)
  assert.equal(after('-frames:v'), '5')
  assert.equal(args().at(-1), join(into, 'f-%02d.jpg'))
  assert.deepEqual(
    frames,
    [0, 2, 4, 6, 8].map((at, i) => ({ file: join(into, `f-0${i + 1}.jpg`), at })),
  )

  await pullFrames(video('video.webm'), out(), 10, { bin: fake('ok') })
  assert.equal(after('-f'), 'matroska,webm')
  await pullFrames(video('video.mov'), out(), 10, { bin: fake('ok') })
  assert.equal(after('-f'), 'mov,mp4,m4a,3gp,3g2,mj2')
})

// A video shorter than it said gives fewer frames; each keeps its own time.
test('fewer frames than asked are paired with the first times, none invented', async () => {
  const frames = await pullFrames(video('video.mp4'), out(), 10, { bin: fake('few:2') })
  assert.deepEqual(
    frames.map(f => f.at),
    [0, 2],
  )
})

test('a file that is not .mp4, .webm or .mov is refused before ffmpeg runs', async () => {
  for (const name of ['video.m3u8', 'video.txt', 'video', 'video.mp4.m3u8']) {
    const bin = fake('ok')
    await assert.rejects(pullFrames(video(name), out(), 10, { bin }), failed('refused'), name)
    assert.equal(ran(), false, name)
  }
})

test('a duration that is not a positive number is refused before ffmpeg runs', async () => {
  for (const duration of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const bin = fake('ok')
    await assert.rejects(pullFrames(video('video.mp4'), out(), duration, { bin }), failed('refused'), String(duration))
    assert.equal(ran(), false, String(duration))
  }
})

const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

// A real video beside the playlist: what a playlist that is followed turns into
// frames, and so into what is sent on to be described.
function segment(): string {
  const file = join(mkdtempSync(join(dir, 'local-')), 'seg.ts')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=160x120:rate=10', file])
  return file
}

// The file comes from someone else's post, and ffmpeg opens whatever a playlist
// names, local files included.
test('an HLS playlist named .mp4 reads nothing', async t => {
  if (!ffmpeg) return t.skip('ffmpeg is not installed')
  for (const target of ['file:///etc/hosts', `file://${segment()}`]) {
    const into = out()
    const playlist = video('video.mp4', `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:4,\n${target}\n#EXT-X-ENDLIST\n`)
    await assert.rejects(pullFrames(playlist, into, 4), failed('failed'), target)
    assert.deepEqual(readdirSync(into), [], target)
  }
})

// ffmpeg 9 no longer takes a playlist without its own extension for HLS, but
// still reads a concat list by its first line.
test('a concat list named .mp4 reads nothing', async t => {
  if (!ffmpeg) return t.skip('ffmpeg is not installed')
  const into = out()
  const local = segment()
  const list = join(local, '..', 'video.mp4')
  writeFileSync(list, 'ffconcat version 1.0\nfile seg.ts\n')
  await assert.rejects(pullFrames(list, into, 4), failed('failed'))
  assert.deepEqual(readdirSync(into), [])
})

test('pullFrames kills ffmpeg at its deadline', async () => {
  const started = Date.now()
  await assert.rejects(
    pullFrames(video('video.mp4'), out(), 10, { bin: fake('sleep'), deadlineMs: 3_000 }),
    failed('timeout'),
  )
  assert.ok(Date.now() - started < 5_000)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(alive(seen().pid), false)
})

test('a missing ffmpeg says so', async () => {
  await assert.rejects(
    pullFrames(video('video.mp4'), out(), 10, { bin: '/nonexistent' }),
    (e: unknown) => failed('missing')(e) && /ffmpeg is not installed/.test((e as Error).message),
  )
})

test('the server environment is not passed on', async () => {
  process.env.KOTHAI_CANARY_KEY = 'secret'
  await pullFrames(video('video.mp4'), out(), 10, { bin: fake('ok') })
  delete process.env.KOTHAI_CANARY_KEY
  // Besides PATH: what sh and macOS add on their own.
  const added = ['PATH', 'PWD', 'OLDPWD', 'SHLVL', '_', '__CF_USER_TEXT_ENCODING']
  assert.ok(seen().env.includes('PATH'))
  assert.deepEqual(
    seen().env.filter(k => !added.includes(k)),
    [],
  )
})

// ffmpeg runs in a group of its own, so it outlives a server that exits.
test('a run still going when the server exits is killed', async () => {
  const bin = fake('sleep')
  const clip = video('video.mp4')
  const runner = fileURLToPath(new URL('../../../apps/server/lib/frames.ts', import.meta.url))
  const server = `
    const { existsSync } = await import('node:fs')
    const { pullFrames } = await import(${JSON.stringify(runner)})
    pullFrames(${JSON.stringify(clip)}, ${JSON.stringify(out())}, 10, { bin: ${JSON.stringify(bin)} }).catch(() => {})
    while (!existsSync(${JSON.stringify(log)})) await new Promise(r => setTimeout(r, 20))
    process.exit(0)`
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', server])
  // Killed, it is an orphan until reaped, and still answers a signal: with the
  // whole suite running, 100 ms was sometimes too soon.
  const { pid } = seen()
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise(r => setTimeout(r, 50))
  assert.equal(alive(pid), false)
})

// ---- probeDuration: yt-dlp gives an Instagram reel no duration, so the file is
// asked. It is the same untrusted file, opened with the same guards.

test('probeDuration passes the plain-video demuxer and file-only protocols, and reads the seconds', async () => {
  const clip = video('video.mp4')
  assert.equal(await probeDuration(clip, { bin: fake('says:12.345000\n') }), 12.345)
  assert.equal(after('-protocol_whitelist'), 'file')
  assert.equal(after('-f'), 'mov,mp4,m4a,3gp,3g2,mj2')
  assert.equal(args().at(-1), clip)
  await probeDuration(video('video.webm'), { bin: fake('says:1') })
  assert.equal(after('-f'), 'matroska,webm')
})

test('probeDuration refuses a file that is not .mp4, .webm or .mov before ffprobe runs', async () => {
  for (const name of ['video.m3u8', 'video.txt', 'video']) {
    const bin = fake('says:1')
    await assert.rejects(probeDuration(video(name), { bin }), failed('refused'), name)
    assert.equal(ran(), false, name)
  }
})

test('a duration ffprobe cannot give fails the probe', async () => {
  for (const said of ['N/A', '', '0', '-3'])
    await assert.rejects(probeDuration(video('video.mp4'), { bin: fake(`says:${said}`) }), failed('failed'), said)
})

test('probeDuration kills ffprobe at its deadline', async () => {
  const started = Date.now()
  await assert.rejects(probeDuration(video('video.mp4'), { bin: fake('sleep'), deadlineMs: 1_000 }), failed('timeout'))
  assert.ok(Date.now() - started < 3_000)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(alive(seen().pid), false)
})

test('a missing ffprobe says so, as a missing ffmpeg does', async () => {
  await assert.rejects(probeDuration(video('video.mp4'), { bin: '/nonexistent' }), failed('missing'))
})

const ffprobe = (() => {
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test('probeDuration reads a real video', async t => {
  if (!ffprobe || !ffmpeg) return t.skip('ffmpeg or ffprobe is not installed')
  const clip = join(mkdtempSync(join(dir, 'real-')), 'out.mp4')
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=3:size=64x64',
    '-pix_fmt',
    'yuv420p',
    clip,
  ])
  assert.ok(Math.abs((await probeDuration(clip)) - 3) < 0.1)
})

// Followed, the list's own `duration` line comes back as the video's: ffprobe
// gives a concat list's length only from that line.
test('a concat list named .mp4 is not followed', async t => {
  if (!ffprobe || !ffmpeg) return t.skip('ffmpeg or ffprobe is not installed')
  const list = join(segment(), '..', 'video.mp4')
  writeFileSync(list, 'ffconcat version 1.0\nfile seg.ts\nduration 4\n')
  await assert.rejects(probeDuration(list), failed('failed'))
})
