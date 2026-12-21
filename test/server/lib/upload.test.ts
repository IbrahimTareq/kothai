// The floor under every file a save takes in: what it is decided from its
// bytes, and how much of it is read before the server stops listening.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const DATA = mkdtempSync(path.join(os.tmpdir(), 'kothai-upload-'))
process.env.KOTHAI_DATA_DIR = DATA
const UPLOADS = path.join(DATA, 'uploads')
mkdirSync(UPLOADS)
const { receiveFile } = await import('../../../apps/server/lib/upload.ts')

const MB = 1024 * 1024
const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))
const kindOf = async (head: Buffer) => (await receiveFile(Readable.from([head]))).sniffed

test('the kind comes from the bytes: JPEG, PNG, WebP, GIF, PDF and HEIC are told apart', async () => {
  const ftyp = (brand: string) => bytes([0, 0, 0, 24], 'ftyp', brand, [0, 0, 0, 0])
  assert.deepEqual(await kindOf(bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF')), { type: 'image', ext: 'jpg' })
  assert.deepEqual(await kindOf(bytes([0x89], 'PNG\r\n\x1a\n')), { type: 'image', ext: 'png' })
  assert.deepEqual(await kindOf(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), { type: 'image', ext: 'webp' })
  assert.deepEqual(await kindOf(bytes('GIF89a')), { type: 'image', ext: 'gif' })
  assert.deepEqual(await kindOf(bytes('GIF87a')), { type: 'image', ext: 'gif' })
  assert.deepEqual(await kindOf(bytes('%PDF-1.7\n')), { type: 'pdf', ext: 'pdf' })
  for (const brand of ['heic', 'heix', 'mif1', 'msf1'])
    await assert.rejects(kindOf(ftyp(brand)), { code: 'heic' }, brand)
  // A RIFF that is not WebP (a WAV), an MP4, a ZIP and HTML.
  for (const other of [bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt '), ftyp('isom'), bytes('PK\x03\x04'), bytes('<html>')])
    await assert.rejects(kindOf(other), { code: 'unsupported_file' })
  await assert.rejects(kindOf(bytes()), { code: 'empty' })
  // Only the files kept above are left; every refused one went.
  assert.equal(readdirSync(UPLOADS).length, 6)
  for (const f of readdirSync(UPLOADS)) rmSync(path.join(UPLOADS, f))
})

test('a body past the cap is cut off while it streams, and its temp file removed', async () => {
  const chunk = Buffer.alloc(MB)
  let read = 0
  const body = Readable.from(
    (function* () {
      yield bytes('%PDF-1.7\n')
      for (; read < 80; read++) yield chunk
    })(),
  )
  await assert.rejects(receiveFile(body), { code: 'too_large' })
  // Stopped soon after the 50 MB a PDF may have, not at the end of the body.
  assert.ok(read * chunk.length < 50 * MB + 4 * chunk.length, `read ${read} MB`)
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
  assert.match(path.basename(file), /^tmp-[\w-]+$/)
})
