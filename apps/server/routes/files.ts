// GET /files/:id: a picture or PDF an item or a chat owns.
import { open } from 'node:fs/promises'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UPLOAD_DIR } from '../config.ts'
import { fileFor } from '../core/db/files.ts'
import { fail, sendFile } from '../lib/http.ts'

// Anything else is sent as bytes to download. A restored backup is a file
// anyone could have made and names its own files, roles and all: an x.html
// among them, served as a page, would run with this person's session. A saved
// original's name comes from its bytes at upload, but a restored one's does
// not, so a PDF is shown only when its own first bytes say so, and sandboxed
// even then.
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

// A file that cannot be opened is no PDF; sendFile then answers it 404.
async function startsAsPdf(at: string): Promise<boolean> {
  const file = await open(at).catch(() => null)
  if (!file) return false
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(5), 0, 5, 0)
    return bytesRead === 5 && buffer.toString('latin1') === '%PDF-'
  } finally {
    await file.close()
  }
}

export async function handleFile(userId: string, req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const file = fileFor(userId, id)
  if (!file) return fail(res, 404, 'not_found', 'file not found')
  const at = path.join(UPLOAD_DIR, path.basename(file.name))
  const pdf = file.role === 'original' && file.name.toLowerCase().endsWith('.pdf') && (await startsAsPdf(at))
  await sendFile(req, res, at, {
    ...(pdf
      ? { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Content-Security-Policy': 'sandbox' }
      : { 'Content-Type': IMAGES[path.extname(file.name).toLowerCase()] ?? 'application/octet-stream' }),
    'X-Content-Type-Options': 'nosniff',
    // The id outlives the picture, which is replaced when a page is read again,
    // so these get a short freshness window and then revalidate — a 304 is ~200
    // bytes against a ~190KB thumbnail — rather than being pinned.
    'Cache-Control': 'private, max-age=3600, must-revalidate',
  })
}
