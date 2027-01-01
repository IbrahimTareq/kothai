// GET /files/:id: a picture, PDF or recording an item or a chat owns.
import { open } from 'node:fs/promises'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UPLOAD_DIR } from '../config.ts'
import { fileFor } from '../core/db/files.ts'
import { audioKind } from '../lib/audio.ts'
import { fail, sendFile } from '../lib/http.ts'

// Anything else is sent as bytes to download. A restored backup is a file
// anyone could have made and names its own files, roles and all: an x.html
// among them, served as a page, would run with this person's session. A saved
// original's name comes from its bytes at upload, but a restored one's does
// not, so a PDF is shown, and a recording played, only when its own first bytes
// say so, and a PDF sandboxed even then.
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}
const AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg' }

// Nothing of a file that cannot be opened; sendFile then answers it 404.
async function headOf(at: string): Promise<Buffer> {
  const file = await open(at).catch(() => null)
  if (!file) return Buffer.alloc(0)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16), 0, 16, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

// Shown inline with no name, a PDF downloaded from the browser's viewer was
// saved under its id. Its title names it instead, less what no file name may
// hold; RFC 5987's form, so any language survives the header.
function inlineAs(title: string | null): string {
  const name = (title ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it strips
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!name) return 'inline'
  const encoded = encodeURIComponent(`${name}.pdf`).replace(
    /['()]/g,
    c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `inline; filename*=UTF-8''${encoded}`
}

export async function handleFile(
  accountId: string,
  req: IncomingMessage,
  res: ServerResponse,
  id: string,
): Promise<void> {
  const file = fileFor(accountId, id)
  if (!file) return fail(res, 404, 'not_found', 'file not found')
  const at = path.join(UPLOAD_DIR, path.basename(file.name))
  const ext = path.extname(file.name).toLowerCase()
  const head = file.role === 'original' ? await headOf(at) : Buffer.alloc(0)
  const pdf = ext === '.pdf' && head.toString('latin1', 0, 5) === '%PDF-'
  const sound = audioKind(head)
  const audio = sound && ext === `.${sound}` ? AUDIO[sound] : undefined
  await sendFile(req, res, at, {
    ...(pdf
      ? {
          'Content-Type': 'application/pdf',
          'Content-Disposition': inlineAs(file.title),
          'Content-Security-Policy': 'sandbox',
        }
      : { 'Content-Type': IMAGES[ext] ?? audio ?? 'application/octet-stream' }),
    'X-Content-Type-Options': 'nosniff',
    // The id outlives the picture, which is replaced when a page is read again,
    // so these get a short freshness window and then revalidate — a 304 is ~200
    // bytes against a ~190KB thumbnail — rather than being pinned.
    'Cache-Control': 'private, max-age=3600, must-revalidate',
  })
}
