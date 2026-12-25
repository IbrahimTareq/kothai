// A file sent to POST /items as the request body: streamed to a temp file in
// uploads, with its cap enforced while it arrives, not after — a body is
// whatever was sent, and one held until its end could fill the disk first.
// What it is comes from its first bytes. Content-Type and the file name are the
// sender's word and are never asked.
import { randomUUID } from 'node:crypto'
import { createWriteStream, readdirSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { UPLOAD_DIR } from '../config.ts'
import { type AudioKind, audioKind, isFilm } from './audio.ts'
import { BadBody } from './http.ts'

// A PDF had 50 MB, and a 25-page picture book was refused (2026-12-26).
const LIMITS = { image: 25 * 1024 * 1024, pdf: 200 * 1024 * 1024, audio: 200 * 1024 * 1024 }

// Bytes cap a file, not what it decodes to: a 1 MB PNG of 16000×16000 took
// 4.2 s and 1.2 GB of memory to make its thumb, on the save request. Checked
// from the header here, and held by the decoder too (links/fetch.ts).
export const MAX_PIXELS = 100_000_000

type Sniffed =
  | { type: 'image'; ext: 'jpg' | 'png' | 'webp' | 'gif' }
  | { type: 'pdf'; ext: 'pdf' }
  | { type: 'audio'; ext: AudioKind }
  | { type: 'heic' }
  | null

const HEAD = 16
const HEIC_BRANDS = ['heic', 'heix', 'mif1', 'msf1']

function sniff(head: Buffer): Sniffed {
  const at = (start: number, end: number) => head.subarray(start, end).toString('latin1')
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { type: 'image', ext: 'jpg' }
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return { type: 'image', ext: 'png' }
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return { type: 'image', ext: 'webp' }
  if (at(0, 6) === 'GIF87a' || at(0, 6) === 'GIF89a') return { type: 'image', ext: 'gif' }
  if (at(0, 5) === '%PDF-') return { type: 'pdf', ext: 'pdf' }
  if (at(4, 8) === 'ftyp' && HEIC_BRANDS.includes(at(8, 12))) return { type: 'heic' }
  const audio = audioKind(head)
  return audio && { type: 'audio', ext: audio }
}

const refuse = {
  too_large: 'That file is too big. Images can be up to 25 MB, PDFs and audio up to 200 MB.',
  heic: "Kothai can't read HEIC photos yet. Save it as JPEG first.",
  unsupported_file: 'Kothai saves images (JPEG, PNG, WebP, GIF), PDFs and audio (MP3, M4A, WAV, OGG).',
  empty: "There's nothing in that file.",
}
// Exported for capture.ts, which refuses an image whose pixels do not decode
// in the same words: a second copy of them would drift.
export const refused = (code: keyof typeof refuse) => new BadBody(code, refuse[code])

// A dot-file, which backups and the library move pass over: as `tmp-<uuid>`,
// a half-arrived upload went into the next backup like any stored file.
const TEMP = '.tmp-'

// At start, before any request: a server killed mid-upload left its temp file
// in uploads for good, as nothing else ever names it.
export function sweepUploads(): void {
  for (const name of readdirSync(UPLOAD_DIR))
    if (name.startsWith(TEMP)) rmSync(path.join(UPLOAD_DIR, name), { force: true })
}

// The temp file is the caller's once this answers (saveCapture takes it over).
export async function receiveFile(
  body: Readable,
): Promise<{ path: string; sniffed: Exclude<Sniffed, null | { type: 'heic' }> }> {
  const file = path.join(UPLOAD_DIR, `${TEMP}${randomUUID()}`)
  let size = 0
  let head = Buffer.alloc(0)
  // A PDF's cap until the first bytes say what it is, then that kind's own.
  let cap = LIMITS.pdf
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      if (head.length < HEAD) {
        head = Buffer.concat([head, chunk]).subarray(0, HEAD)
        const type = head.length === HEAD ? sniff(head)?.type : undefined
        if (type && type !== 'heic') cap = LIMITS[type]
      }
      if (size > cap) return done(refused('too_large'))
      done(null, chunk)
    },
  })
  try {
    await pipeline(body, count, createWriteStream(file))
    if (size === 0) throw refused('empty')
    const sniffed = sniff(head)
    if (!sniffed) throw refused('unsupported_file')
    if (sniffed.type === 'heic') throw refused('heic')
    if (sniffed.type === 'image') await decodable(file)
    // A phone's voice memo and a film can open with the same bytes.
    if (sniffed.ext === 'm4a' && (await isFilm(file))) throw refused('unsupported_file')
    return { path: file, sniffed }
  } catch (e) {
    await rm(file, { force: true })
    throw e
  }
}

// Header-only. Bytes behind an image's first few that do not decode answered
// 500 with sharp's own message.
async function decodable(file: string): Promise<void> {
  const { width = 0, height = 0 } = await sharp(file)
    .metadata()
    .catch(() => {
      throw refused('unsupported_file')
    })
  if (width * height > MAX_PIXELS)
    throw new BadBody('too_large', 'That image is too big. Images can be up to 100 megapixels.')
}
