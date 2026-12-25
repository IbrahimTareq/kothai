// HTTP plumbing shared by the router and route handlers: JSON responses,
// request-body parsing, pasted-image persistence, and static file serving.
import { writeFile } from 'node:fs/promises'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createGzip, gzip } from 'node:zlib'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Stats } from 'node:fs'
import type { z } from 'zod'
import { UPLOAD_DIR } from '../config.ts'

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(LIB_DIR, '..', '..', '..', 'dist') // built client at repo root

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

// ---- compression -------------------------------------------------------

// Smaller than this, a body fits in one packet either way.
const WORTH_PACKING = 1024
// Text only: pictures, PDFs and audio are compressed already.
const TEXT = /^(text\/|image\/svg)/

// "gzip;q=0" is how a client says it does not take it.
const takesGzip = (req: IncomingMessage): boolean =>
  String(req.headers['accept-encoding'] ?? '')
    .split(',')
    .some(e => /^\s*gzip\s*(;\s*q=(1|0\.0*[1-9]).*)?$/i.test(e))

// ---- tiny helpers ------------------------------------------------------
export function json(res: ServerResponse, code: number, obj: unknown): void {
  const body = JSON.stringify(obj)
  const type = { 'Content-Type': 'application/json; charset=utf-8' }
  if (Buffer.byteLength(body) < WORTH_PACKING) {
    res.writeHead(code, type)
    return void res.end(body)
  }
  const vary = { ...type, Vary: 'Accept-Encoding' }
  if (!takesGzip(res.req)) {
    res.writeHead(code, vary)
    return void res.end(body)
  }
  // The head goes now, not when the packing is done: a handler that fails after
  // answering must find the answer begun (router.ts), not send a second one.
  res.writeHead(code, { ...vary, 'Content-Encoding': 'gzip' })
  // Off the main thread, which every other request is waiting for.
  gzip(body, (err, packed) => (err ? res.destroy(err) : res.end(packed)))
}

// Every refusal carries a code, which is what a client branches on; the words are
// for a person and may change.
export const fail = (res: ServerResponse, status: number, code: string, error: string): void =>
  json(res, status, { error, code })

function readBody(req: IncomingMessage, limit = 25 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        reject(new BadBody('too_large', 'payload too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (_e) {
        reject(new BadBody('bad_json', 'invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

// A body the router refuses by itself (its catch), so that no handler has to.
export class BadBody extends Error {
  // The last three are a file's, refused by lib/upload.ts.
  code: 'bad_json' | 'invalid_input' | 'too_large' | 'empty' | 'heic' | 'unsupported_file'
  constructor(code: BadBody['code'], message: string) {
    super(message)
    this.code = code
  }
}

// The body, checked against its schema. Nothing else in the server reads one
// unchecked: `{"name":{"a":1}}` used to make a space called "[object Object]".
export async function readBodyAs<T>(req: IncomingMessage, schema: z.ZodType<T>, limit?: number): Promise<T> {
  const body = await readBody(req, limit)
  const out = schema.safeParse(body)
  if (out.success) return out.data
  const [issue] = out.error.issues
  const at = issue.path.join('.')
  throw new BadBody('invalid_input', at ? `${at}: ${issue.message}` : issue.message)
}

// Persist a pasted (base64 data-URL) image to disk. Answers where, or null.
export async function saveImage(dataUrl: string): Promise<string | null> {
  const m = /^data:(image\/(png|jpe?g|gif|webp));base64,(.+)$/i.exec(dataUrl)
  if (!m) return null
  const ext = m[2].toLowerCase().replace('jpeg', 'jpg')
  const name = `${randomUUID()}.${ext}`
  const absPath = path.join(UPLOAD_DIR, name)
  await writeFile(absPath, Buffer.from(m[3], 'base64'))
  return absPath
}

// ---- static files ------------------------------------------------------

// A Vite content hash in the filename (index-CKKCRydn.js): the URL changes
// whenever the bytes do, which is what makes pinning it forever safe.
const HASHED_RE = /-[A-Za-z0-9_-]{8,}\.\w+$/

// Decided from the URL rather than the resolved file, so a request that falls
// through to the SPA shell is treated as the route it asked for, not as
// index.html.
export function cacheControlFor(urlPath: string): string {
  if (HASHED_RE.test(urlPath)) return 'public, max-age=31536000, immutable'
  // index.html (directly or via the SPA fallback) and any other unhashed
  // asset: cacheable, but checked every time so a deploy lands immediately.
  return 'no-cache'
}

// Strong validator over the two things that change when a file is rewritten.
// Size alone would miss an in-place overwrite of identical length, so mtime
// is what actually carries the change.
function etagFor(stat: Stats): string {
  return `"${Math.floor(stat.mtimeMs).toString(16)}-${stat.size.toString(16)}"`
}

// Per RFC 9110 an If-None-Match, when present, wins outright and
// If-Modified-Since is not consulted at all.
function isFresh(req: IncomingMessage, etag: string, mtimeMs: number): boolean {
  const inm = req.headers['if-none-match']
  if (inm) return inm.split(',').some(t => t.trim() === etag)
  const ims = req.headers['if-modified-since']
  if (!ims) return false
  const since = Date.parse(ims)
  // Last-Modified only has second precision, so compare at that resolution.
  return Number.isFinite(since) && Math.floor(mtimeMs / 1000) <= Math.floor(since / 1000)
}

// The part a player asks for, to start in the middle of an episode: its first and
// last byte. Null for the whole file, which is also the answer to a range this
// does not read (several at once, or backwards) and to the rest of a file that
// has been replaced since (If-Range). RFC 9110, section 14.
function askedPart(req: IncomingMessage, etag: string, size: number): [number, number] | 'past' | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') ?? []
  if (!from && !to) return null
  if (req.headers['if-range'] && req.headers['if-range'] !== etag) return null
  // "-500" is the last 500.
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  if (start >= size) return 'past'
  return end < start ? null : [start, end]
}

// A file with its validators. The whole point of the gallery: on a revisit,
// hundreds of thumbnails answer 304 instead of re-sending their bytes.
export async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  headers: { 'Content-Type': string; 'Cache-Control': string } & Record<string, string>,
): Promise<void> {
  if (!existsSync(filePath)) return fail(res, 404, 'not_found', 'Not found')
  const stat = statSync(filePath)
  const text = TEXT.test(headers['Content-Type']) && stat.size >= WORTH_PACKING
  // Never a part: a range counts the file's own bytes.
  const pack = text && !req.headers.range && takesGzip(req)
  // A strong ETag promises the same bytes, and packed they are others.
  const etag = pack ? etagFor(stat).replace(/"$/, '-gz"') : etagFor(stat)
  const all = {
    ...headers,
    ETag: etag,
    'Last-Modified': new Date(stat.mtimeMs).toUTCString(),
    ...(text && { Vary: 'Accept-Encoding' }),
  }
  if (isFresh(req, etag, stat.mtimeMs)) {
    res.writeHead(304, all)
    res.end()
    return
  }
  if (pack) {
    res.writeHead(200, { ...all, 'Content-Encoding': 'gzip' })
    return await pipeline(createReadStream(filePath), createGzip(), res)
  }
  // Streamed, not read whole: an audio file is up to 200 MB.
  const { size } = stat
  const part = askedPart(req, etag, size)
  if (part === 'past') {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` })
    return void res.end()
  }
  const [start, end] = part ?? [0, size - 1]
  res.writeHead(part ? 206 : 200, {
    ...all,
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    ...(part && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
  })
  if (size === 0) return void res.end()
  await pipeline(createReadStream(filePath, { start, end }), res)
}

// The built client, from ./dist.
export async function serveStatic(req: IncomingMessage, res: ServerResponse, urlPath: string): Promise<void> {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')
  let filePath = path.join(PUBLIC_DIR, rel)
  if (!filePath.startsWith(PUBLIC_DIR)) return fail(res, 403, 'forbidden', 'forbidden')
  // SPA fallback: extension-less paths (/everything, /settings, …) are
  // client-side routes, so serve the app shell instead of 404ing.
  if (!existsSync(filePath) && !path.extname(rel)) filePath = path.join(PUBLIC_DIR, 'index.html')
  await sendFile(req, res, filePath, {
    'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
    'Cache-Control': cacheControlFor(urlPath),
  })
}
