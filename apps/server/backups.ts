// Backups written by the server itself: the archive every backup is (the
// download, the copy a restore saves first, the automatic one), and the
// schedule that keeps the newest few in data/backups.
//
// Why VACUUM INTO rather than copying data/library.db: the database runs in WAL
// mode, so the main file on disk is only part of the state, and copying it
// from under a running server can capture a torn combination of file and log.
// VACUUM INTO reads one consistent snapshot (committed WAL frames included)
// and writes a fresh, compacted database — no need to stop the container
// first. That is the difference between "back this up on a PaaS" being
// possible and not.
//
// Uploads ride along because the database alone was not a backup: while
// meta-* thumbnails regenerate from their source URLs, images the user pasted
// or dropped exist nowhere else. A plain tar so that `tar -xzf` — not only
// this app — can open it.
//
// Local on purpose: it is what makes "restore yesterday" possible on an install
// whose owner never set anything up, and on a PaaS it is the only copy there
// is until someone downloads one from Settings. A copy on this disk is no
// defence against losing the disk — that is what Download backup is for.
import { createWriteStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat, statfs, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import type { Writable } from 'node:stream'
import { createGzip } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { BackupSchedule } from '@kothai/api'
import { DATA_DIR, UPLOAD_DIR } from './config.ts'
import { copyLibraryTo } from './core/db/backup.ts'
import { libraryId, ownerId } from './core/db/open.ts'
import * as settings from './core/db/settings.ts'

// A backup momentarily needs free space equal to the database's size, so two
// at once need double. One at a time is also simply all a single-user app can
// want, and a double-clicked download button is the likely cause of a second.
// Held here rather than by each caller, because there are three: a download,
// the copy a restore saves first, and the automatic backup.
let writing = false

// One ustar header for a plain file — the only entry kind a backup holds, and
// the only one lib/tar.ts will extract.
function tarHeader(name: string, size: number, mtimeMs: number): Buffer {
  const h = Buffer.alloc(512)
  h.write(name, 0, 100)
  h.write('0000644\0', 100)
  h.write('0000000\0', 108)
  h.write('0000000\0', 116)
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  h.write(
    `${Math.floor(mtimeMs / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    136,
  )
  h.write('0', 156)
  h.write('ustar\u000000', 257)
  h.fill(' ', 148, 156)
  const sum = h.reduce((a, b) => a + b, 0)
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return h
}

async function* tarEntries(files: { name: string; abs: string }[], checkLibrary: () => void): AsyncGenerator<Buffer> {
  for (const { name, abs } of files) {
    // Opened before its header is written: a file deleted since it was listed is
    // left out, where it used to fail the whole backup, and one deleted from here
    // on can still be read. Never the database: without it this is no backup.
    const file = await open(abs).catch(err => {
      if (err.code !== 'ENOENT' || !name.startsWith('uploads/')) throw err
      checkLibrary()
      return null
    })
    if (!file) continue
    try {
      const { size, mtimeMs } = await file.stat()
      yield tarHeader(name, size, mtimeMs)
      // The header has already promised `size` bytes, so exactly that many are
      // read; a file that shrank meanwhile would otherwise shift every entry
      // after it and leave an archive that unpacks as garbage.
      let sent = 0
      if (size) {
        for await (const chunk of file.createReadStream({ end: size - 1, autoClose: false })) {
          sent += chunk.length
          yield chunk
        }
      }
      if (sent !== size) throw new Error(`${name} changed while it was being backed up.`)
      yield Buffer.alloc((512 - (size % 512)) % 512)
    } finally {
      await file.close()
    }
  }
}

// Dot-files skipped: a .DS_Store that Finder left in data/uploads is not the
// user's, and lib/tar.ts refuses the whole archive over a name like it.
async function uploadFiles(): Promise<{ name: string; abs: string }[]> {
  const entries = await readdir(UPLOAD_DIR, { withFileTypes: true }).catch(() => [])
  return entries
    .filter(e => e.isFile() && !e.name.startsWith('.'))
    .map(e => ({ name: `uploads/${e.name}`, abs: path.join(UPLOAD_DIR, e.name) }))
}

// The whole library into `out`, as a .tar.gz. `onSnapshot` runs once the
// database copy exists and before a byte is written — the last moment a
// failure can still be answered with a status code instead of a cut-off
// download.
export async function writeBackup(out: Writable, onSnapshot: () => void = () => {}): Promise<void> {
  if (writing) throw Object.assign(new Error('A backup is already being prepared.'), { code: 'backup_in_progress' })
  writing = true
  // Under DATA_DIR because VACUUM INTO's target has to be on the same
  // filesystem as the database, and because that is the directory the operator
  // has already sized for it. A UUID name cannot collide — VACUUM INTO refuses
  // to overwrite an existing file.
  const snapshot = path.join(DATA_DIR, `backup-${randomUUID()}.db`)
  // Once only: by the second call another backup may be the one writing.
  let over: Promise<void> | undefined
  const finish = () => {
    // Absent if the copy never got that far; its journal is there only if it was cut short.
    over ??= Promise.all([snapshot, `${snapshot}-journal`].map(f => unlink(f).catch(() => {}))).then(() => {
      writing = false
    })
    return over
  }
  try {
    // An erased library takes every file at once: left out, they would make a
    // backup with no pictures that passed for a good one. Its id changes before
    // any file goes, so once the listing is known to be whole only a file found
    // missing needs to ask again.
    const library = libraryId()
    const checkLibrary = () => {
      if (libraryId() !== library) throw new Error('The library was erased or restored while it was being backed up.')
    }
    copyLibraryTo(snapshot)
    onSnapshot()
    // Streamed rather than buffered: this is the whole library, and reading it
    // into memory to send it would defeat running on a small box.
    const files = [{ name: 'library.db', abs: snapshot }, ...(await uploadFiles())]
    checkLibrary()
    const entries = async function* () {
      yield* tarEntries(files, checkLibrary)
      // Before the end is sent: whoever has it may ask for another at once, and
      // was refused while this one was still being cleared away.
      await finish()
      yield Buffer.alloc(1024)
    }
    await pipeline(entries(), createGzip(), out)
  } finally {
    await finish()
  }
}

// ---- kept on disk -------------------------------------------------------------

// `daily` is the automatic one, however often it is made: the name is from when
// a day was the only choice, and the phone app reads it.
type Kind = 'daily' | 'before-restore' | 'before-merge'
// An automatic backup is named like a download, so a file copied off the volume is
// recognisably the same thing.
const PREFIX: Record<Kind, string> = {
  daily: 'kothai-backup',
  'before-restore': 'before-restore',
  'before-merge': 'before-merge',
}
// Each copy is the whole library, so every one kept costs its full size. How many
// automatic ones is the person's to say; a restore's copy, or a merge's
// (core/merge-duplicates.ts), only has to outlast finding out it was a mistake.
const KEEP = 3
// What a backup must leave free. SQLite fails a write it has no room for, and
// the live database shares this disk.
const HEADROOM = 256 * 1024 * 1024

const BACKUP_DIR = path.join(DATA_DIR, 'backups')
// Also what the download route trusts: a name has to match this to be served.
const NAME = /^(kothai-backup|before-restore|before-merge)-[0-9T-]+Z\.tar\.gz$/

interface BackupFile {
  name: string
  kind: Kind
  at: string
  size: number
}

// Why the last automatic backup did not happen, until one does. Settings and the
// banner across the app show it (routes/status.ts): the container log is the
// only other place a failure shows, and nobody reads that daily. In memory:
// after a restart the next hourly check simply tries again, and says so if it
// fails.
let failure: { at: string; error: string } | null = null

export async function listBackups(): Promise<{ files: BackupFile[]; failure: typeof failure }> {
  const names = await readdir(BACKUP_DIR).catch(() => [])
  const files = await Promise.all(
    names
      .filter(name => NAME.test(name))
      .map(async (name): Promise<BackupFile | null> => {
        // Gone between the listing and the stat when pruning ran meanwhile.
        const info = await stat(path.join(BACKUP_DIR, name)).catch(() => null)
        if (!info) return null
        const kind = (Object.keys(PREFIX) as Kind[]).find(k => name.startsWith(`${PREFIX[k]}-`)) ?? 'daily'
        return { name, kind, at: new Date(info.mtimeMs).toISOString(), size: info.size }
      }),
  )
  return {
    files: files.filter(f => f !== null).sort((a, b) => b.at.localeCompare(a.at)),
    failure,
  }
}

// A backup is about the database and every upload; the VACUUM INTO copy
// needs the database's size again while it exists.
async function checkSpace(): Promise<void> {
  const size = (file: string) =>
    stat(file)
      .then(s => s.size)
      .catch(() => 0)
  const uploads = await readdir(UPLOAD_DIR).catch(() => [])
  const uploadBytes = (await Promise.all(uploads.map(n => size(path.join(UPLOAD_DIR, n))))).reduce((a, b) => a + b, 0)
  const db = (await size(path.join(DATA_DIR, 'library.db'))) + (await size(path.join(DATA_DIR, 'library.db-wal')))
  const needed = 2 * db + uploadBytes + HEADROOM
  const { bavail, bsize } = await statfs(DATA_DIR)
  const free = bavail * bsize
  if (free < needed) {
    const mb = (n: number) => `${Math.ceil(n / 1024 ** 2)} MB`
    throw new Error(`Not enough disk space for a backup: it needs about ${mb(needed)}, and ${mb(free)} is free.`)
  }
}

// Writes a backup into data/backups and answers its path from DATA_DIR. It is
// written under a .partial name and renamed once complete, so a crash midway
// leaves nothing that could be mistaken for a backup, or restored as one.
export async function saveBackup(kind: Kind): Promise<string> {
  await mkdir(BACKUP_DIR, { recursive: true })
  await checkSpace()
  const name = `${PREFIX[kind]}-${new Date().toISOString().replace(/[:.]/g, '-')}.tar.gz`
  const partial = path.join(BACKUP_DIR, `${name}.partial`)
  const out = createWriteStream(partial)
  // Open before anything can fail: removing the file while the stream is
  // still opening it would leave it re-created, empty, behind the removal.
  await once(out, 'open')
  try {
    await writeBackup(out)
    await rename(partial, path.join(BACKUP_DIR, name))
  } catch (err) {
    out.destroy()
    await rm(partial, { force: true })
    throw err
  }
  const { files } = await listBackups()
  const stale = files.filter(f => f.kind === kind).slice(kind === 'daily' ? settings.backups(ownerId()).keep : KEEP)
  await Promise.all(stale.map(f => unlink(path.join(BACKUP_DIR, f.name)).catch(() => {})))
  return `backups/${name}`
}

// The date and time a clock in `zone` shows, written as if it were UTC, so that
// "3 in the morning" is plain arithmetic there and stays 3 across a clock change.
function wallClock(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at)
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value)
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'))
}

// Whether the last time the schedule names has passed with no backup since.
// Asked of the past, not the future, so one missed while the server was off is
// made when it is back.
function isDue({ every, weekday, time }: BackupSchedule, newest: number, now: number): boolean {
  const clock = wallClock(now, time.zone)
  const last = new Date(clock)
  last.setUTCHours(time.hour, 0, 0, 0)
  if (last.getTime() > clock) last.setUTCDate(last.getUTCDate() - 1)
  if (every === 'week') last.setUTCDate(last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7))
  if (every === 'month') last.setUTCDate(1)
  return wallClock(newest, time.zone) < last.getTime()
}

// What apps/server/index.ts calls every hour. Hourly rather than a timer set for
// the next backup because the clock is read off the newest file: a restart, or a
// day the server was off, costs at most an hour of lateness instead of a day.
export async function backupIfDue(): Promise<void> {
  const { enabled, ...schedule } = settings.backups(ownerId())
  if (!enabled) return
  // Only one backup is ever written at a time, so with none running a
  // .partial file can only be one a crash interrupted.
  if (!writing) {
    const names = await readdir(BACKUP_DIR).catch(() => [])
    await Promise.all(names.filter(n => n.endsWith('.partial')).map(n => rm(path.join(BACKUP_DIR, n), { force: true })))
  }
  const newest = (await listBackups()).files.find(f => f.kind === 'daily')
  if (newest && !isDue(schedule, Date.parse(newest.at), Date.now())) return
  try {
    await saveBackup('daily')
    failure = null
  } catch (err) {
    // A download or a restore's copy is being written; next hour, then.
    if ((err as { code?: string }).code === 'backup_in_progress') return
    console.error('[backups] automatic backup failed:', err)
    failure = { at: new Date().toISOString(), error: err instanceof Error ? err.message : String(err) }
  }
}
