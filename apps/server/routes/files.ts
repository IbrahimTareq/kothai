// GET /files/:id: a picture an item or a chat owns.
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UPLOAD_DIR } from '../config.ts'
import { fileFor } from '../core/db/files.ts'
import { ownerId } from '../core/db/open.ts'
import { fail, sendFile } from '../lib/http.ts'

// Anything else is sent as bytes to download. A restored backup is a file
// anyone could have made and names its own pictures: an x.html among them,
// served as a page, would run with this person's session.
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export async function handleFile(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const file = fileFor(ownerId(), id)
  if (!file) return fail(res, 404, 'not_found', 'file not found')
  await sendFile(req, res, path.join(UPLOAD_DIR, path.basename(file.name)), {
    'Content-Type': IMAGES[path.extname(file.name).toLowerCase()] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    // The id outlives the picture, which is replaced when a page is read again,
    // so these get a short freshness window and then revalidate — a 304 is ~200
    // bytes against a ~190KB thumbnail — rather than being pinned.
    'Cache-Control': 'private, max-age=3600, must-revalidate',
  })
}
