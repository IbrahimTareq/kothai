// The library's one database file, data/library.db: the connection, the
// transaction every writer goes through, and the numbers kept beside the data.
// Nothing outside core/db/ writes SQL.
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

// Read by file name, so 002 runs after 001. A migration is never edited once
// released: an install that already ran it would never see the change.
const migrations = () =>
  readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'))

// Each step is one transaction with its own schema number, so a step that
// fails leaves the library exactly as the last good one left it.
//
// A step that rebuilds a table to change a CHECK (SQLite cannot alter one)
// starts with `-- foreign_keys: off`: with enforcement on, dropping the old
// items table cascades into every tag, passage, space entry and job of every
// item. The pragma does nothing inside a transaction, so it is set before
// BEGIN, and the references are checked by hand before the step commits.
export function migrate(d: DatabaseSync, steps: string[] = migrations()): void {
  const hasMeta = d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'meta'").get()
  const at = hasMeta ? Number(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value) : 0
  if (at > steps.length) throw new Error('This library was written by a newer version of Kothai. Update Kothai first.')
  for (let n = at; n < steps.length; n++) {
    const keysOff = steps[n].startsWith('-- foreign_keys: off')
    if (keysOff) d.exec('PRAGMA foreign_keys = OFF')
    try {
      // Inside the try: a BEGIN that failed (another writer holding the file)
      // skipped the finally and left foreign keys off on the connection.
      d.exec('BEGIN IMMEDIATE')
      d.exec(steps[n])
      // The check reads the whole library, not what the step touched: a
      // reference broken before it was reported as the step's doing.
      const broken = keysOff && d.prepare('PRAGMA foreign_key_check').get()
      if (broken)
        throw new Error(
          `The library has a broken reference: ${broken.table}${broken.rowid === null ? '' : ` row ${broken.rowid}`} points to a missing ${broken.parent}. Nothing was changed.`,
        )
      d.prepare("UPDATE meta SET value = ? WHERE key = 'schema'").run(String(n + 1))
      d.exec('COMMIT')
    } catch (e) {
      if (d.isTransaction) d.exec('ROLLBACK')
      throw e
    } finally {
      if (keysOff) d.exec('PRAGMA foreign_keys = ON')
    }
  }
}

// A connection to a library file, brought up to the current schema. Used as is
// by the move, which builds a library that is not the live one, and without a
// log: SQLite ignores a full disk when it folds a log into its file on closing,
// and a move that ran out of room right there reported success over a broken
// library.
export function connect(file: string, { log = true } = {}): DatabaseSync {
  const d = new DatabaseSync(file)
  try {
    d.exec(`PRAGMA foreign_keys = ON; PRAGMA journal_mode = ${log ? 'WAL' : 'DELETE'};
      PRAGMA synchronous = ${log ? 'NORMAL' : 'FULL'}; PRAGMA busy_timeout = 5000`)
    migrate(d)
    return d
  } catch (e) {
    d.close()
    throw e
  }
}

let current: DatabaseSync | null = null

export function openLibrary(file: string): DatabaseSync {
  current = connect(file)
  return current
}

export function db(): DatabaseSync {
  if (!current) throw new Error('the library is not open')
  return current
}

// test-only: a fresh empty library that touches no disk.
export const _useMemoryDb = (): DatabaseSync => openLibrary(':memory:')

// Runs `fn` with every store function reading and writing `d` instead. For the
// move, which fills a library that is not open yet. Synchronous, so nothing
// else can run meanwhile and write to the wrong one.
export function withLibrary<T>(d: DatabaseSync, fn: () => T): T {
  const live = current
  current = d
  try {
    return fn()
  } finally {
    current = live
  }
}

// A nested call joins the outer one, so a function that writes can be used
// alone or as part of something larger. An inner failure dooms the whole even
// if the outer function catches it: half of it was already written.
let doomed = false
export function transaction<T>(fn: () => T): T {
  const d = db()
  if (d.isTransaction) {
    try {
      return fn()
    } catch (e) {
      doomed = true
      throw e
    }
  }
  doomed = false
  d.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    if (doomed) throw new Error('part of this change failed, so none of it was saved')
    d.exec('COMMIT')
    return out
  } catch (e) {
    // SQLite has already rolled back by itself after some errors (a full disk);
    // a second ROLLBACK would throw and hide the reason.
    if (d.isTransaction) d.exec('ROLLBACK')
    throw e
  }
}

const meta = (key: string): string => String(db().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)

// Every write to an item or a space takes the next number. Kept in the file, so
// a client's place in the changes feed survives a restart; the counter used to
// live in memory, and every restart made every client load everything again.
export const nextRev = (): number =>
  Number(
    db().prepare("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'changes' RETURNING value").get()
      ?.value,
  )

export const currentRev = (): number => Number(meta('changes'))

// Which library this is. A restore or a wipe replaces everything at once and
// takes a new id, which is how a client learns to start afresh.
export const libraryId = (): string => meta('library_id')

export function newLibraryId(): void {
  db().prepare("UPDATE meta SET value = ? WHERE key = 'library_id'").run(randomUUID())
}

// The owner of this install's library, whose id its rows carry. Requests use
// whoever signed in (router.ts); this is for work no request asked for: starting
// up, the daily backup, the record of AI calls, the move from 1.4, and claiming
// the account. Never a member (024_members.sql), however the clock was set when
// they joined.
export function ownerId(): string {
  const row = db().prepare('SELECT id FROM users WHERE library IS NULL ORDER BY created_at, id LIMIT 1').get()
  if (row) return String(row.id)
  const id = randomUUID()
  db().prepare('INSERT INTO users (id, created_at) VALUES (?, ?)').run(id, new Date().toISOString())
  return id
}
