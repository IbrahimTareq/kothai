// A file sent to POST /items as the request body: streamed to a temp file in
// uploads, with its cap enforced while it arrives, not after — a body is
// whatever was sent, and one held until its end could fill the disk first.
// What it is comes from its first bytes. Content-Type and the file name are the
// sender's word and are never asked.
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { UPLOAD_DIR } from '../config.ts'
import { BadBody } from './http.ts'

const LIMITS = { image: 25 * 1024 * 1024, pdf: 50 * 1024 * 1024 }

type Sniffed =
  | { type: 'image'; ext: 'jpg' | 'png' | 'webp' | 'gif' }
  | { type: 'pdf'; ext: 'pdf' }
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
  return null
}

const refuse = {
  too_large: 'That file is too big. Images can be up to 25 MB, PDFs up to 50 MB.',
  heic: "Kothai can't read HEIC photos yet. Save it as JPEG first.",
  unsupported_file: 'Kothai saves images (JPEG, PNG, WebP, GIF) and PDFs.',
  empty: "There's nothing in that file.",
}
const refused = (code: keyof typeof refuse) => new BadBody(code, refuse[code])

// The temp file is the caller's once this answers (saveCapture takes it over).
export async function receiveFile(
  body: Readable,
): Promise<{ path: string; sniffed: Exclude<Sniffed, null | { type: 'heic' }> }> {
  const file = path.join(UPLOAD_DIR, `tmp-${randomUUID()}`)
  let size = 0
  let head = Buffer.alloc(0)
  // A PDF's cap until the first bytes say it is an image, then an image's.
  let cap = LIMITS.pdf
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      if (head.length < HEAD) {
        head = Buffer.concat([head, chunk]).subarray(0, HEAD)
        if (head.length === HEAD && sniff(head)?.type === 'image') cap = LIMITS.image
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
    return { path: file, sniffed }
  } catch (e) {
    await rm(file, { force: true })
    throw e
  }
}
