// An episode's audio: fetched from wherever its page said, told by its bytes,
// and cut at its pauses. Every step is on a stranger's file.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AudioFailed, audioKind, cutAudio, downloadAudio } from '../../../apps/server/lib/audio.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-audio-test-'))
const into = () => mkdtempSync(join(dir, 'd-'))
const failed = (reason: AudioFailed['reason'], transient: boolean) => (e: unknown) =>
  e instanceof AudioFailed && e.reason === reason && e.transient === transient
const MP3 = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0', 'latin1'), Buffer.alloc(2_000)])

// ---- downloading -----------------------------------------------------------------

type Answer = (res: http.ServerResponse) => void
let answer: Answer = res => res.end(MP3)
const server = http.createServer((_req, res) => answer(res))
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
after(() => {
  server.closeAllConnections()
  server.close()
})
const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
// The guard sees a public host and the bytes come from here: what is under test
// is what the guard does with a redirect, and what is done with the body.
const net = {
  fetchImpl: ((_url: string, init?: RequestInit) => fetch(local, init)) as typeof fetch,
  lookup: async (host: string) => [{ address: host === 'inside.example' ? '10.0.0.5' : '93.184.216.34', family: 4 }],
  allowPrivate: false,
}
const get = (where: string, more: Parameters<typeof downloadAudio>[2] = {}) =>
  downloadAudio('https://cdn.example/a.mp3', where, { net, ...more })

test('an episode’s audio is written to disk as it came', async () => {
  answer = res => res.end(MP3)
  const where = into()
  const file = await get(where)
  assert.deepEqual(readFileSync(file), MP3)
  assert.equal(readdirSync(where).length, 1)
})

test('a redirect to a private address is refused', async () => {
  for (const to of ['http://169.254.169.254/latest/meta-data/', 'http://inside.example/a.mp3', 'file:///etc/passwd']) {
    answer = res => res.writeHead(302, { location: to }).end()
    const where = into()
    await assert.rejects(get(where), failed('failed', false), to)
    assert.deepEqual(readdirSync(where), [])
  }
})

test('an endless body stops at the cap', async () => {
  let sent = 0
  answer = res => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' })
    const pump = () => {
      while (!res.destroyed) {
        sent += 64 * 1024
        if (!res.write(sent === 64 * 1024 ? Buffer.concat([MP3, Buffer.alloc(64 * 1024)]) : Buffer.alloc(64 * 1024)))
          return void res.once('drain', pump)
      }
    }
    pump()
  }
  const where = into()
  await assert.rejects(get(where, { maxBytes: 1_000_000 }), failed('too_big', false))
  assert.deepEqual(readdirSync(where), [])
  assert.ok(sent < 60_000_000, `${sent} bytes sent`)
})

test('a size announced past the cap is refused before it is fetched', async () => {
  answer = res => {
    res.writeHead(200, { 'content-length': '2000000' })
    res.write(MP3)
  }
  await assert.rejects(get(into(), { maxBytes: 1_000_000 }), failed('too_big', false))
})

test('the deadline covers the body, not only the headers', async () => {
  answer = res => {
    res.writeHead(200)
    res.write(MP3)
  }
  const where = into()
  const started = Date.now()
  await assert.rejects(get(where, { deadlineMs: 400 }), failed('timeout', true))
  assert.ok(Date.now() - started < 3_000)
  assert.deepEqual(readdirSync(where), [])
})

test('a page or a playlist called audio is not', async () => {
  for (const body of ['<!doctype html><title>Gone</title>', '#EXTM3U\n#EXTINF:4,\nfile:///etc/passwd\n', '']) {
    answer = res => res.end(body)
    const where = into()
    await assert.rejects(get(where), failed('not_audio', false), body)
    assert.deepEqual(readdirSync(where), [])
  }
})

test('gone is final, busy or down is not', async () => {
  for (const [status, transient] of [
    [404, false],
    [403, false],
    [429, true],
    [503, true],
  ] as const) {
    answer = res => res.writeHead(status).end()
    await assert.rejects(get(into()), failed('failed', transient), String(status))
  }
})

// ---- telling what it is ----------------------------------------------------------

test('the kind comes from the bytes', () => {
  const bytes = (...parts: (string | number[])[]) =>
    Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))
  assert.equal(audioKind(bytes('ID3', [4, 0])), 'mp3')
  assert.equal(audioKind(bytes([0xff, 0xfb, 0x90, 0x64])), 'mp3')
  assert.equal(audioKind(bytes([0xff, 0xf3, 0x40, 0xc4])), 'mp3')
  assert.equal(audioKind(bytes([0, 0, 0, 32], 'ftypM4A ')), 'm4a')
  assert.equal(audioKind(bytes([0, 0, 0, 32], 'ftypisom')), 'm4a')
  assert.equal(audioKind(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')), 'wav')
  assert.equal(audioKind(bytes('OggS', [0])), 'ogg')
  for (const no of [
    bytes('<!doctype html>'),
    bytes('#EXTM3U\n'),
    bytes('ffconcat version 1.0'),
    bytes([0, 0, 0, 32], 'ftypheic'),
    bytes([0, 0, 0, 32], 'ftypavif'),
    bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '),
    bytes([0xff, 0xd8, 0xff, 0xe0]), // a JPEG
    bytes([0xff, 0xf1, 0x50, 0x80]), // raw AAC, which nothing here reads
    Buffer.alloc(0),
  ])
    assert.equal(audioKind(no), null, no.toString('latin1'))
})

// ---- cutting ---------------------------------------------------------------------

const fixture = fileURLToPath(new URL('../../fixtures/fake-ffmpeg.ts', import.meta.url))
let n = 0
let log = ''
function fake(mode: string): string {
  const bin = join(dir, `ffmpeg-${++n}`)
  log = `${bin}.json`
  const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
  writeFileSync(bin, `#!/bin/sh\nexec ${[process.execPath, fixture, mode, log].map(quoted).join(' ')} "$@"\n`)
  chmodSync(bin, 0o755)
  return bin
}
const args = () => (JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }).args
const file = (name: string, body: Buffer | string = MP3) => {
  const at = join(into(), name)
  writeFileSync(at, body)
  return at
}

test('ffmpeg may open that one file, as the kind its bytes say it is', async () => {
  for (const [body, demuxer] of [
    [MP3, 'mp3'],
    ['RIFF\0\0\0\0WAVEfmt ', 'wav'],
    ['OggS\0', 'ogg'],
    ['\0\0\0 ftypM4A ', 'mov,mp4,m4a,3gp,3g2,mj2'],
  ] as const) {
    const audio = file('x.m3u8', body)
    // The stand-in writes no audio, so the cut itself fails; what it was asked is kept.
    await assert.rejects(cutAudio(audio, into(), 100, { bin: fake('says:') }), failed('failed', false))
    const [first, i] = [args(), args().indexOf('-i')]
    assert.equal(first[first.indexOf('-protocol_whitelist') + 1], 'file')
    assert.equal(first[first.indexOf('-f') + 1], demuxer)
    assert.ok(first.indexOf('-f') < i && first.indexOf('-protocol_whitelist') < i, 'said of the input')
    assert.equal(first[i + 1], audio)
    for (const [flag, value] of [
      ['-ac', '1'],
      ['-ar', '16000'],
      ['-t', '100'],
    ])
      assert.equal(first[first.indexOf(flag) + 1], value)
  }
})

test('what is not audio never reaches ffmpeg', async () => {
  await assert.rejects(
    cutAudio(file('x.mp3', '<html>'), into(), 100, { bin: '/nonexistent' }),
    failed('not_audio', false),
  )
})

test('a missing ffmpeg says so, and a hung one is stopped', async () => {
  await assert.rejects(cutAudio(file('x.mp3'), into(), 100, { bin: '/nonexistent' }), failed('missing', false))
  await assert.rejects(
    cutAudio(file('x.mp3'), into(), 100, { bin: fake('sleep'), deadlineMs: 500 }),
    failed('timeout', true),
  )
})

const real = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
// A tone that stops where `quiet` says, [from, to) in seconds.
function tone(seconds: number, quiet: [number, number][], name = 'tone.mp3'): string {
  const at = join(into(), name)
  const silent = quiet.map(([a, b]) => `between(t,${a},${b})`).join('+') || '0'
  const graph = `aevalsrc='if(${silent},0,0.5*sin(2*PI*440*t))':d=${seconds}:s=44100`
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', graph, '-ac', '2', at])
  return at
}
const close = (a: number, b: number, by = 0.2) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)

test('it is cut inside its pauses, and at 60 seconds where there is none', async t => {
  if (!real) return t.skip('ffmpeg is not installed')
  // A pause at 10 is too early for the first piece and one at 41 is shorter than
  // the one at 50. None falls 30 to 60 seconds after that, and one does after the
  // cut at 111.
  const quiet: [number, number][] = [
    [10, 12],
    [41, 41.6],
    [50, 52],
    [155, 157],
  ]
  const where = into()
  const pieces = await cutAudio(tone(200, quiet), where, 4 * 3600)
  assert.deepEqual(
    pieces.map(p => Math.round(p.at)),
    [0, 51, 111, 156],
  )
  close(pieces[1].at, 51)
  close(pieces[2].at - pieces[1].at, 60)
  close(pieces[3].at, 156)
  let end = 0
  for (const p of pieces) {
    close(p.at, end, 0.05)
    end = p.at + p.seconds
  }
  close(end, 200)
  for (const p of pieces.slice(0, -1)) assert.ok(p.seconds >= 30 && p.seconds <= 60.2, `${p.seconds}`)
  assert.equal(readdirSync(where).length, pieces.length, 'nothing else is left')
})

test('each piece is small speech audio: one channel, 16 kHz', async t => {
  if (!real) return t.skip('ffmpeg is not installed')
  const [piece, ...rest] = await cutAudio(tone(5, [], 'a.ogg'), into(), 3600)
  assert.equal(rest.length, 0)
  const said = execFileSync('ffprobe', [
    ...['-v', 'error', '-show_entries', 'stream=channels,sample_rate', '-of', 'csv=p=0', piece.file],
  ])
  assert.equal(said.toString().trim(), '16000,1')
  assert.equal(audioKind(readFileSync(piece.file)), 'mp3')
})

test('no more than `maxSeconds` of it is read', async t => {
  if (!real) return t.skip('ffmpeg is not installed')
  const pieces = await cutAudio(tone(100, []), into(), 70)
  close(
    pieces.reduce((sum, p) => sum + p.seconds, 0),
    70,
  )
})
