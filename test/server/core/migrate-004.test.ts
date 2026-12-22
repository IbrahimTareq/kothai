// 004 rebuilds items, contents, files and jobs to widen their CHECKs. A rebuild
// drops the old table, and with foreign keys on that drop would cascade into
// every child: tags, passages, spaces and jobs of every item, gone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrate } from '../../../apps/server/core/db/open.ts'

const dir = path.join(import.meta.dirname, '../../../apps/server/core/db/migrations')
const steps = readdirSync(dir)
  .filter(f => f.endsWith('.sql'))
  .sort()
  .map(f => readFileSync(path.join(dir, f), 'utf8'))

const TABLES = ['items', 'item_tags', 'contents', 'files', 'passages', 'space_items', 'spaces', 'jobs', 'chat_messages']

function atSchema3(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 3))
  d.exec(`
    INSERT INTO users (id, created_at) VALUES ('u', 'now');
    INSERT INTO items (id, user_id, type, url, canonical_url, title, created_at, updated_at, rev)
      VALUES ('a', 'u', 'link', 'https://x/a', 'https://x/a', 'A', '2026-01-01', '2026-01-01', 1),
             ('b', 'u', 'video', 'https://x/b', 'https://x/b', 'B', '2026-01-02', '2026-01-02', 2),
             ('gone', 'u', 'link', NULL, NULL, 'C', '2026-01-03', '2026-01-03', 3);
    DELETE FROM items WHERE id = 'gone';
    INSERT INTO item_tags VALUES ('u', 'a', 0, 'one'), ('u', 'a', 1, 'two'), ('u', 'b', 0, 'one');
    INSERT INTO contents VALUES ('a', 'page', 'the article', 'now'), ('b', 'captions', 'spoken', 'now');
    INSERT INTO chats VALUES ('c', 'u', 'Chat', 'now', 'now', 0);
    INSERT INTO chat_messages (id, chat_id, pos, role, text) VALUES ('m', 'c', 0, 'user', 'hi');
    INSERT INTO files VALUES ('f1', 'u', 'a', NULL, 'thumb', 0, 'a.jpg', 1.5),
                             ('f2', 'u', 'b', NULL, 'slide', 0, 'b.jpg', NULL),
                             ('f3', 'u', NULL, 'm', 'chat', 0, 'm.jpg', NULL);
    INSERT INTO passages VALUES (1, 'u', 'a', 'card', 0, 'zebra crossing'), (2, 'u', 'b', 'body', 0, 'spoken');
    INSERT INTO passage_words (rowid, owner, text) VALUES (1, 'u', 'zebra crossing'), (2, 'u', 'spoken');
    INSERT INTO spaces (id, user_id, name, created_at, rev) VALUES ('s', 'u', 'S', 'now', 4);
    INSERT INTO space_items VALUES ('s', 'a', 'in', 1);
    INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason)
      VALUES ('u', 'a', 'label', 'ai', 10, 'waiting', 'save');`)
  return d
}

const count = (d: DatabaseSync, table: string) => Number(d.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n)
const counts = (d: DatabaseSync) => Object.fromEntries(TABLES.map(t => [t, count(d, t)]))
const indexes = (d: DatabaseSync) =>
  d
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map(r => String(r.name))

function at4(): DatabaseSync {
  const d = atSchema3()
  migrate(d, steps.slice(0, 4))
  return d
}

test('a library with items, tags, files, passages, spaces and jobs keeps every row through 004', () => {
  const d = atSchema3()
  const before = counts(d)
  const beforeIndexes = indexes(d)
  const seq = d.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'items'").get()?.seq
  migrate(d, steps.slice(0, 4))
  assert.equal(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, '4')
  assert.deepEqual(counts(d), before)
  assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(), [])
  assert.deepEqual(indexes(d), [...beforeIndexes, 'items_client'].sort())
  // A deleted item's number is not handed out again: seq orders the board.
  assert.equal(d.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'items'").get()?.seq, seq)
  const words = d
    .prepare('SELECT p.item_id FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE passage_words MATCH ?')
    .all('zebra')
  assert.deepEqual(
    words.map(r => r.item_id),
    ['a'],
  )
  // The children still point at the rebuilt items: deleting one takes them along.
  d.exec("DELETE FROM items WHERE id = 'a'")
  for (const t of ['item_tags', 'contents', 'passages', 'space_items', 'jobs'])
    assert.equal(d.prepare(`SELECT count(*) AS n FROM ${t} WHERE item_id = 'a'`).get()?.n, 0, t)
  assert.equal(count(d, 'files'), 2)
})

test('after 004 an image, a PDF and a note can be stored, with an original file and a read job', () => {
  const d = at4()
  d.exec(`
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev)
      VALUES ('i', 'u', 'image', 'I', 'now', 'now', 5), ('p', 'u', 'pdf', 'P', 'now', 'now', 6),
             ('n', 'u', 'note', 'N', 'now', 'now', 7);
    INSERT INTO files VALUES ('o', 'u', 'p', NULL, 'original', 0, 'p.pdf', NULL),
                             ('in', 'u', 'n', NULL, 'inline', 0, 'n.jpg', NULL);
    INSERT INTO contents VALUES ('p', 'file', 'pdf text', 'now'), ('n', 'article', 'note text', NULL);
    INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason)
      VALUES ('u', 'p', 'read', 'ai', 10, 'waiting', 'save');`)
  assert.equal(count(d, 'items'), 5)
  assert.throws(() =>
    d.exec(
      "INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev) VALUES ('x', 'u', 'song', 'X', 'now', 'now', 8)",
    ),
  )
})

test('two items may share no client id, and any number may have none', () => {
  const d = at4()
  const add = (id: string, clientId: string | null) =>
    d
      .prepare(
        "INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev, client_id) VALUES (?, 'u', 'note', '', 'now', 'now', 9, ?)",
      )
      .run(id, clientId)
  add('x1', 'c1')
  assert.throws(() => add('x2', 'c1'), /UNIQUE/)
  add('y1', null)
  add('y2', null)
})

test('foreign keys are enforced again once the step is done', () => {
  const d = at4()
  assert.equal(d.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
})

test('a step that leaves a broken reference is undone', () => {
  const d = atSchema3()
  assert.throws(
    () => migrate(d, [...steps.slice(0, 3), "-- foreign_keys: off\nDELETE FROM items WHERE id = 'a'"]),
    // Which reference SQLite names first differs between builds, and a table
    // without row ids has no row number: CI named space_items, a laptop item_tags.
    /The library has a broken reference: \w+( row \d+)? points to a missing items/,
  )
  assert.equal(count(d, 'items'), 2)
  assert.equal(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, '3')
  assert.equal(d.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
})

// The check reads the whole library, so a reference broken long before the
// step was reported as "migration 4 left a broken foreign key", blaming it.
test('a reference broken before the step is named, and the step is not blamed', () => {
  const brokenBy = (orphan: string) => {
    const d = atSchema3()
    d.exec(`PRAGMA foreign_keys = OFF; ${orphan}; PRAGMA foreign_keys = ON`)
    try {
      migrate(d, [...steps.slice(0, 3), '-- foreign_keys: off\nSELECT 1'])
    } catch (e) {
      return (e as Error).message
    }
    assert.fail('the step ran over a broken reference')
  }
  const file = brokenBy("INSERT INTO files VALUES ('f9', 'u', 'nope', NULL, 'thumb', 0, 'x.jpg', 1)")
  assert.match(
    file,
    /^The library has a broken reference: files row \d+ points to a missing items\. Nothing was changed\.$/,
  )
  // A table without rowids has no row number to give.
  const tag = brokenBy("INSERT INTO item_tags VALUES ('u', 'nope', 0, 'orphan')")
  assert.equal(tag, 'The library has a broken reference: item_tags points to a missing items. Nothing was changed.')
})

// BEGIN sat outside the try, so a step that could not start (the file locked
// by another writer) left foreign keys off on the connection for good.
test('a step that cannot start leaves foreign keys on', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'kothai-migrate-')), 'library.db')
  const d = new DatabaseSync(file)
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 3))
  const other = new DatabaseSync(file)
  other.exec('BEGIN IMMEDIATE')
  assert.throws(() => migrate(d, [...steps.slice(0, 3), '-- foreign_keys: off\nSELECT 1']), /locked|busy/)
  assert.equal(d.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
  other.exec('ROLLBACK')
  other.close()
  d.close()
})
