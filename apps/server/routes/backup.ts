// GET /api/backup — the whole library as a .tar.gz download, and POST
// /api/restore (below), which takes the same file back. The archive itself,
// and why it is built the way it is, lives in apps/server/backups.ts.
import { createWriteStream, existsSync, renameSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DATA_DIR, UPLOAD_DIR } from '../config.ts'
import { saveBackup, writeBackup } from '../backups.ts'
import { checkLibraryFile, replaceLibrary } from '../core/db/backup.ts'
import { moveLibrary } from '../core/db/move.ts'
import { ownerId } from '../core/db/open.ts'
import { extractTar } from '../lib/tar.ts'
import { json } from '../lib/http.ts'

export async function handleBackup(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    // No Content-Length: the archive is compressed as it streams, so its size
    // is not known until the last byte.
    await writeBackup(res, () =>
      res.writeHead(200, {
        'Content-Type': 'application/gzip',
        'Content-Disposition': `attachment; filename="kothai-backup-${new Date().toISOString().slice(0, 10)}.tar.gz"`,
        'Cache-Control': 'no-store',
      }),
    )
  } catch (err) {
    const code = (err as { code?: string }).code
    // Refused before a byte was written: another backup holds the disk.
    if (code === 'backup_in_progress') return json(res, 409, { error: (err as Error).message, code })
    console.error('[backup] failed:', err)
    // Once the headers are out the client is already reading the archive; the
    // only honest signal left is to break the connection so the download
    // fails loudly instead of arriving silently truncated.
    if (res.headersSent) res.destroy()
    else json(res, 500, { error: 'Could not prepare the backup.', code: 'backup_failed' })
  }
}

// ---- restore ----------------------------------------------------------------
// POST /api/restore — the library replaced by a backup's while the server keeps
// running, so a restore needs no shell and no container restart (on a PaaS
// there is neither). Content only: items, spaces, chats and uploads come from
// the backup; model settings stay this install's, because they describe this
// machine, not the library.

const GZIP_MAGIC = Buffer.from([0x1f, 0x8b])
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0')

// One at a time: two would each swap the uploads folder under the other.
let restoring = false

export async function handleRestore(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // CSRF, checked here and not only by the password gate: with no password set
  // nothing else stands between another site and this route, and text/plain is
  // a body any page can POST cross-origin with no preflight. octet-stream is
  // not CORS-safelisted, so a cross-origin sender is stopped at the preflight.
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/octet-stream')) {
    return json(res, 415, { error: 'Send the backup as application/octet-stream.', code: 'content_type_required' })
  }
  if (restoring) return json(res, 409, { error: 'A restore is already running.', code: 'restore_in_progress' })
  restoring = true
  // Answered once it is over, not before: a reply sent first let the client's
  // next request find it still going.
  const answer = await restore(req).finally(() => {
    restoring = false
  })
  json(res, ...answer)
}

async function restore(source: AsyncIterable<Buffer>): Promise<[number, unknown]> {
  // Under DATA_DIR so the staged uploads can be renamed into place, which only
  // works within one filesystem.
  const staging = path.join(DATA_DIR, `restore-${randomUUID()}`)
  await mkdir(staging)
  try {
    const file = path.join(staging, 'library.db')
    let uploads: string | null
    try {
      uploads = await stage(source, staging)
      const old = path.join(staging, 'kothai.db')
      // Anything up to 1.4, through the same move the server makes when it
      // first starts on such a library, with all of its checks.
      if (existsSync(old)) moveLibrary(old, file, uploads ?? UPLOAD_DIR)
      checkLibraryFile(file)
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Could not read that backup.'
      return [400, { error, code: 'bad_backup' }]
    }
    // The library being replaced, kept as an ordinary backup: restoring the
    // wrong file is undone by restoring this one.
    const savedAs = await saveBackup('before-restore')
    const { items, spaces, chats } = swapIn(file, uploads, staging)
    return [200, { restored: { notes: items, collections: spaces, chats }, savedAs }]
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'backup_in_progress') return [409, { error: (err as Error).message, code }]
    throw err
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

// Unpacks the backup into `staging` and answers where its uploads went, or null
// for a backup that carries none. The first bytes decide the format: gzip is a
// backup from GET /api/backup; SQLite's own header is a bare database, which is
// what that route returned before it carried uploads — people have those.
async function stage(source: AsyncIterable<Buffer>, staging: string): Promise<string | null> {
  const chunks = source[Symbol.asyncIterator]()
  let head = Buffer.alloc(0)
  while (head.length < SQLITE_MAGIC.length) {
    const next = await chunks.next()
    if (next.done) break
    head = Buffer.concat([head, next.value])
  }
  const body = Readable.from(
    (async function* () {
      yield head
      for (let next = await chunks.next(); !next.done; next = await chunks.next()) yield next.value
    })(),
  )
  if (head.subarray(0, GZIP_MAGIC.length).equals(GZIP_MAGIC)) {
    const gunzip = createGunzip()
    const [names] = await Promise.all([extractTar(gunzip, staging), pipeline(body, gunzip)])
    if (!names.includes('library.db') && !names.includes('kothai.db')) throw new Error('This backup holds no database.')
    // A library with no uploads still replaces the uploads directory — empty.
    const uploads = path.join(staging, 'uploads')
    await mkdir(uploads, { recursive: true })
    return uploads
  }
  if (head.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
    const file = path.join(staging, 'bare.db')
    await pipeline(body, createWriteStream(file))
    renameSync(file, path.join(staging, isOld(file) ? 'kothai.db' : 'library.db'))
    return null
  }
  throw new Error('This is not a Kothai backup — choose a file from Download backup.')
}

// Whether a bare database is from 1.4 or before.
function isOld(file: string): boolean {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    return db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'notes'").get() !== undefined
  } catch {
    return false // damaged: checkLibraryFile says so
  } finally {
    db?.close()
  }
}

// The files and the database together, with nothing awaited, so no request and
// no job can run between the two and see pictures of one library beside the
// items of the other. Jobs still running were for the library that has gone;
// their results are thrown away (finish in core/db/jobs.ts).
function swapIn(file: string, uploads: string | null, staging: string) {
  const replaced = path.join(staging, 'replaced')
  if (uploads) {
    renameSync(UPLOAD_DIR, replaced)
    renameSync(uploads, UPLOAD_DIR)
  }
  try {
    return replaceLibrary(ownerId(), file)
  } catch (err) {
    if (uploads) {
      renameSync(UPLOAD_DIR, uploads)
      renameSync(replaced, UPLOAD_DIR)
    }
    throw err
  }
}
