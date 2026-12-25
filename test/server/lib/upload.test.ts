// The floor under every file a save takes in: what it is decided from its
// bytes, and how much of it is read before the server stops listening.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'

const DATA = mkdtempSync(path.join(os.tmpdir(), 'kothai-upload-'))
process.env.KOTHAI_DATA_DIR = DATA
const UPLOADS = path.join(DATA, 'uploads')
mkdirSync(UPLOADS)
const { receiveFile, sweepUploads } = await import('../../../apps/server/lib/upload.ts')
const { shrinkThumb } = await import('../../../apps/server/links/fetch.ts')

const MB = 1024 * 1024
const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))
const kindOf = async (head: Buffer) => (await receiveFile(Readable.from([head]))).sniffed
const picture = (format: 'jpeg' | 'png' | 'webp' | 'gif') =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: '#c33' } })
    .toFormat(format)
    .toBuffer()

// A real PNG of `side`×`side` pixels in a few KB: one bit a pixel, all zero.
function bigPng(side: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header[8] = 1 // bit depth; colour type 0, grey
  const rows = Buffer.alloc((1 + Math.ceil(side / 8)) * side)
  return Buffer.concat([
    bytes([0x89], 'PNG\r\n\x1a\n'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test('the kind comes from the bytes: JPEG, PNG, WebP, GIF, PDF and HEIC are told apart', async () => {
  const ftyp = (brand: string) => bytes([0, 0, 0, 24], 'ftyp', brand, [0, 0, 0, 0])
  const gif87 = await picture('gif')
  gif87.write('GIF87a', 0, 'latin1')
  assert.deepEqual(await kindOf(await picture('jpeg')), { type: 'image', ext: 'jpg' })
  assert.deepEqual(await kindOf(await picture('png')), { type: 'image', ext: 'png' })
  assert.deepEqual(await kindOf(await picture('webp')), { type: 'image', ext: 'webp' })
  assert.deepEqual(await kindOf(await picture('gif')), { type: 'image', ext: 'gif' })
  assert.deepEqual(await kindOf(gif87), { type: 'image', ext: 'gif' })
  assert.deepEqual(await kindOf(bytes('%PDF-1.7\n')), { type: 'pdf', ext: 'pdf' })
  for (const brand of ['heic', 'heix', 'mif1', 'msf1'])
    await assert.rejects(kindOf(ftyp(brand)), { code: 'heic' }, brand)
  assert.deepEqual(await kindOf(bytes('ID3', [4, 0])), { type: 'audio', ext: 'mp3' })
  assert.deepEqual(await kindOf(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')), { type: 'audio', ext: 'wav' })
  assert.deepEqual(await kindOf(bytes('OggS', [0])), { type: 'audio', ext: 'ogg' })
  assert.deepEqual(await kindOf(ftyp('M4A ')), { type: 'audio', ext: 'm4a' })
  // A RIFF that is neither, a QuickTime film, a ZIP and HTML.
  for (const other of [bytes('RIFF', [1, 2, 3, 4], 'AVI LIST'), ftyp('qt  '), bytes('PK\x03\x04'), bytes('<html>')])
    await assert.rejects(kindOf(other), { code: 'unsupported_file' })
  await assert.rejects(kindOf(bytes()), { code: 'empty' })
  // Only the files kept above are left; every refused one went.
  assert.equal(readdirSync(UPLOADS).length, 10)
  for (const f of readdirSync(UPLOADS)) rmSync(path.join(UPLOADS, f))
})

test('a body past the cap is cut off while it streams, and its temp file removed', async () => {
  const chunk = Buffer.alloc(MB)
  let read = 0
  const body = Readable.from(
    (function* () {
      yield bytes('%PDF-1.7\n')
      for (; read < 240; read++) yield chunk
    })(),
  )
  await assert.rejects(receiveFile(body), { code: 'too_large' })
  // Stopped soon after the 200 MB a PDF may have, not at the end of the body.
  assert.ok(read * chunk.length < 200 * MB + 4 * chunk.length, `read ${read} MB`)
  assert.deepEqual(readdirSync(UPLOADS), [])
})

test('an image stops at its own, smaller cap', async () => {
  const body = Readable.from([bytes('GIF89a'), Buffer.alloc(25 * MB)])
  await assert.rejects(receiveFile(body), { code: 'too_large' })
  assert.deepEqual(readdirSync(UPLOADS), [])
})

test('a file within its cap is kept as a temp file in uploads', async () => {
  const { path: file, sniffed } = await receiveFile(Readable.from([bytes('%PD'), bytes('F-1.7\n')]))
  assert.deepEqual(sniffed, { type: 'pdf', ext: 'pdf' })
  assert.equal(path.dirname(file), UPLOADS)
  // A dot-file: backups and the library move pass over it while it arrives.
  assert.match(path.basename(file), /^\.tmp-[\w-]+$/)
})

// A server killed mid-upload left its temp file in uploads for good.
test('temp files a stopped server left are cleared at start, and nothing else', () => {
  const kept = readdirSync(UPLOADS).filter(f => !f.startsWith('.tmp-'))
  writeFileSync(path.join(UPLOADS, '.tmp-left-behind'), 'half a file')
  writeFileSync(path.join(UPLOADS, 'orig-kept.pdf'), '%PDF')
  sweepUploads()
  assert.deepEqual(readdirSync(UPLOADS).sort(), [...kept, 'orig-kept.pdf'].sort())
})

// Every image is decoded on the save request to make its thumb. A 1 MB PNG of
// 16000×16000 took 4.2 s and 1.2 GB of memory there; its header says so first.
test('an image of more than 100 megapixels is refused from its header, and its temp file removed', async () => {
  const kept = readdirSync(UPLOADS)
  await assert.rejects(receiveFile(Readable.from([bigPng(10_001)])), {
    code: 'too_large',
    message: 'That image is too big. Images can be up to 100 megapixels.',
  })
  assert.deepEqual(readdirSync(UPLOADS), kept)
})

// Bytes behind an image's first few answered 500 with sharp's own message.
test('an image that does not decode is refused as not an image', async () => {
  const kept = readdirSync(UPLOADS)
  await assert.rejects(receiveFile(Readable.from([bytes([0x89], 'PNG\r\n\x1a\n', 'not really a picture')])), {
    code: 'unsupported_file',
  })
  assert.deepEqual(readdirSync(UPLOADS), kept)
})

// A link's picture reaches the same decoder without passing the check above.
test('a thumb is never made from more than 100 megapixels', async () => {
  await assert.rejects(shrinkThumb(bigPng(10_001)), /pixel limit/)
  assert.equal((await shrinkThumb(bigPng(10_000))).width, 960)
})

// A phone that loses signal mid-upload. Pinned, not fixed: the stream fails
// with the socket, and the temp file goes with it.
test('a client that hangs up mid-upload leaves no temp file', async t => {
  const kept = readdirSync(UPLOADS)
  let outcome: Promise<unknown> | undefined
  const server = http.createServer(req => {
    outcome = receiveFile(req)
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const socket = net.connect((server.address() as AddressInfo).port, '127.0.0.1')
  await new Promise(r => socket.on('connect', r))
  socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10000000\r\n\r\n%PDF-1.7\n')
  socket.write(Buffer.alloc(100_000))
  while (readdirSync(UPLOADS).length === kept.length) await new Promise(r => setTimeout(r, 5))
  socket.destroy()
  await assert.rejects(outcome as Promise<unknown>)
  assert.deepEqual(readdirSync(UPLOADS), kept)
})

test('audio and a PDF may be 200 MB, and no more', async () => {
  const kept = readdirSync(UPLOADS)
  const of = (head: Buffer, mb: number) =>
    receiveFile(
      Readable.from(
        (function* () {
          yield head
          for (let i = 0; i < mb; i++) yield Buffer.alloc(MB)
        })(),
      ),
    )
  for (const head of [bytes('ID3', [4, 0], 'and enough to tell'), bytes('%PDF-1.7\n and enough to tell')]) {
    const { path: file } = await of(head, 60)
    rmSync(file)
  }
  await assert.rejects(of(bytes('ID3', [4, 0], 'and enough to tell'), 201), { code: 'too_large' })
  await assert.rejects(of(bytes('%PDF-1.7\n and enough to tell'), 201), { code: 'too_large' })
  assert.deepEqual(readdirSync(UPLOADS), kept)
})

// A phone's voice memo and a film can have the very same first bytes: what is in
// an MP4 is said further in.
test('an MP4 with a picture in it is a film, not a recording', async t => {
  const make = (...args: string[]) => {
    const at = path.join(DATA, `made-${args.length}.mp4`)
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', ...args, at])
    return readFileSync(at)
  }
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
  } catch {
    return t.skip('ffmpeg is not installed')
  }
  assert.deepEqual(await kindOf(make('-c:a', 'aac')), { type: 'audio', ext: 'm4a' })
  const film = make('-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x64', '-pix_fmt', 'yuv420p')
  await assert.rejects(kindOf(film), { code: 'unsupported_file' })
})
