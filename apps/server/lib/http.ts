// HTTP plumbing shared by the router and route handlers: JSON responses,
// request-body parsing, pasted-image persistence, and static file serving.
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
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

// ---- tiny helpers ------------------------------------------------------
export function json(res: ServerResponse, code: number, obj: unknown): void {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(body)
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
  const etag = etagFor(stat)
  const all = { ...headers, ETag: etag, 'Last-Modified': new Date(stat.mtimeMs).toUTCString() }
  if (isFresh(req, etag, stat.mtimeMs)) {
    res.writeHead(304, all)
    res.end()
    return
  }
  const data = await readFile(filePath)
  res.writeHead(200, all)
  res.end(data)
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
