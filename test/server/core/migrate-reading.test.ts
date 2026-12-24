// 008 lays the ground for reading: highlights, key points, and the two CHECKs
// that admit them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrate, withLibrary } from '../../../apps/server/core/db/open.ts'
import { indexed } from '../../helpers/library.ts'

const dir = path.join(import.meta.dirname, '../../../apps/server/core/db/migrations')
const steps = readdirSync(dir)
  .filter(f => f.endsWith('.sql'))
  .sort()
  .map(f => readFileSync(path.join(dir, f), 'utf8'))

function atSchema7(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 7))
  d.exec(`
    INSERT INTO users (id, created_at) VALUES ('u', 'now');
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev)
      VALUES ('a', 'u', 'note', 'T', 'now', 'now', 1);`)
  return d
}

const all = (d: DatabaseSync, sql: string) =>
  d
    .prepare(sql)
    .all()
    .map(r => ({ ...r }))
const indexes = (d: DatabaseSync, table: string) =>
  all(d, `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' ORDER BY name`)

test('the migration keeps every passage id and the word index still finds them', () => {
  const d = atSchema7()
  d.exec(`
    INSERT INTO passages (id, user_id, item_id, kind, pos, text, page, at)
      VALUES (3, 'u', 'a', 'card', 0, 'zebra crossing', NULL, NULL), (9, 'u', 'a', 'body', 1, 'spoken', 2, 40);
    INSERT INTO passage_words (rowid, owner, text) VALUES (3, 'u', 'zebra crossing'), (9, 'u', 'spoken');
    INSERT INTO vectors (user_id, model, passage_id, v) VALUES ('u', 'm', 9, x'00');`)
  const passages = all(d, 'SELECT * FROM passages ORDER BY id')
  const before = indexes(d, 'passages')

  migrate(d, steps)

  assert.deepEqual(
    all(d, 'SELECT * FROM passages ORDER BY id'),
    passages.map(p => ({ ...p, found_id: null })),
  )
  assert.deepEqual(all(d, 'SELECT passage_id FROM vectors'), [{ passage_id: 9 }], 'the drop cascaded into no vector')
  assert.deepEqual(indexes(d, 'passages'), before)
  assert.deepEqual(
    withLibrary(d, () => [indexed('zebra'), indexed('spoken')]),
    [['a'], ['a']],
  )
  d.exec("INSERT INTO passages (user_id, item_id, kind, pos, text) VALUES ('u', 'a', 'highlight', 2, 'marked')")
  assert.equal(d.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
})

test('jobs keep their rows and indexes, and admit a points job', () => {
  const d = atSchema7()
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, run_after, lease_until, reason, error)
    VALUES ('u', 'a', 'read', 'file', 30, 'failed', 5, 7, NULL, 'save', 'boom')`)
  const jobs = all(d, 'SELECT * FROM jobs')
  const before = indexes(d, 'jobs')

  migrate(d, steps)

  assert.deepEqual(all(d, 'SELECT * FROM jobs'), jobs)
  assert.deepEqual(indexes(d, 'jobs'), before)
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason)
    VALUES ('u', 'a', 'points', 'ai', 30, 'waiting', 'save')`)
})

test('highlights go when their item is removed for good', () => {
  const d = atSchema7()
  migrate(d, steps)
  d.exec("INSERT INTO annotations (id, user_id, item_id, quote, created_at) VALUES ('h', 'u', 'a', 'q', 'now')")

  d.exec("DELETE FROM items WHERE id = 'a'")

  assert.deepEqual(all(d, 'SELECT id FROM annotations'), [])
})
