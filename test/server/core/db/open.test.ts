import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  _useMemoryDb,
  db,
  libraryId,
  migrate,
  newLibraryId,
  nextRev,
  openLibrary,
  ownerId,
  transaction,
} from '../../../../apps/server/core/db/open.ts'

const tables = (d: DatabaseSync) =>
  d
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(r => String(r.name))

function inFile(fn: (file: string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kothai-open-'))
  try {
    fn(path.join(dir, 'library.db'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('migrations apply once, and the file reopens with what it held', () => {
  inFile(file => {
    openLibrary(file)
    const id = libraryId()
    db().exec("INSERT INTO users (id, created_at) VALUES ('u1', 'now')")
    db().close()
    openLibrary(file)
    assert.equal(libraryId(), id)
    assert.equal(db().prepare('SELECT count(*) AS n FROM users').get()?.n, 1)
    assert.equal(db().prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, '16')
    db().close()
  })
})

test('every connection enforces foreign keys and waits for a busy file', () => {
  inFile(file => {
    openLibrary(file)
    assert.equal(db().prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
    assert.equal(db().prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
    assert.equal(db().prepare('PRAGMA busy_timeout').get()?.timeout, 5000)
    db().close()
  })
})

test('a migration that fails leaves the old schema number and no new tables', () => {
  const d = new DatabaseSync(':memory:')
  const first = "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '0')"
  migrate(d, [first])
  assert.throws(() => migrate(d, [first, 'CREATE TABLE extra (a); CREATE TABLE broken (']))
  assert.deepEqual(tables(d), ['meta'])
  assert.equal(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, '1')
})

test('a library written by a newer Kothai is refused, not misread', () => {
  const d = new DatabaseSync(':memory:')
  d.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '9')")
  assert.throws(() => migrate(d, ['SELECT 1']), /newer version of Kothai/)
})

test('nested transactions are one: a throw anywhere undoes all of it', () => {
  const d = _useMemoryDb()
  const add = (id: string) => d.prepare("INSERT INTO users (id, created_at) VALUES (?, 'now')").run(id)
  const count = () => d.prepare('SELECT count(*) AS n FROM users').get()?.n
  assert.throws(() =>
    transaction(() => {
      add('a')
      transaction(() => add('b'))
      throw new Error('late')
    }),
  )
  assert.equal(count(), 0)
  // Caught by the outer function, which would otherwise commit half the work.
  assert.throws(() =>
    transaction(() => {
      add('a')
      try {
        transaction(() => {
          add('b')
          throw new Error('inner')
        })
      } catch {}
    }),
  )
  assert.equal(count(), 0)
  assert.equal(
    transaction(() => {
      add('a')
      return 'kept'
    }),
    'kept',
  )
  assert.equal(count(), 1)
})

test('the change counter carries on after the file is reopened', () => {
  inFile(file => {
    openLibrary(file)
    const before = [nextRev(), nextRev()]
    assert.equal(before[1], before[0] + 1)
    db().close()
    openLibrary(file)
    assert.equal(nextRev(), before[1] + 1)
    db().close()
  })
})

test('ownerId makes one unclaimed user and answers it from then on', () => {
  const d = _useMemoryDb()
  const id = ownerId()
  assert.equal(ownerId(), id)
  assert.deepEqual(
    d
      .prepare('SELECT id, email, password_hash FROM users')
      .all()
      .map(r => ({ ...r })),
    [{ id, email: null, password_hash: null }],
  )
})

test('newLibraryId gives the library a new identity', () => {
  _useMemoryDb()
  const before = libraryId()
  newLibraryId()
  assert.notEqual(libraryId(), before)
})

test('the word index keeps vowel signs apart and ignores accents', () => {
  const d = _useMemoryDb()
  const add = d.prepare("INSERT INTO passage_words (rowid, owner, text) VALUES (?, 'u', ?)")
  add.run(1, 'কলা খুব ভালো')
  add.run(2, 'a small café')
  const find = (q: string) =>
    d
      .prepare('SELECT rowid FROM passage_words WHERE passage_words MATCH ?')
      .all(`text:"${q}"`)
      .map(r => r.rowid)
  assert.deepEqual(find('কলো'), [])
  assert.deepEqual(find('কলা'), [1])
  assert.deepEqual(find('cafe'), [2])
})
