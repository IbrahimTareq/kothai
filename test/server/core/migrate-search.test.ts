// 007 gives search its schema: where in a source a passage is, a third key
// scope, the measured floor, and one more read of every saved PDF.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrate } from '../../../apps/server/core/db/open.ts'

const dir = path.join(import.meta.dirname, '../../../apps/server/core/db/migrations')
const steps = readdirSync(dir)
  .filter(f => f.endsWith('.sql'))
  .sort()
  .map(f => readFileSync(path.join(dir, f), 'utf8'))

function atSchema6(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 6))
  d.exec("INSERT INTO users (id, created_at) VALUES ('u', 'now')")
  return d
}

const add = (d: DatabaseSync, id: string, type: string, source?: string, deletedAt: string | null = null) => {
  d.prepare(
    `INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev, deleted_at)
     VALUES (?, 'u', ?, 'T', 'now', 'now', 1, ?)`,
  ).run(id, type, deletedAt)
  if (source) d.prepare("INSERT INTO contents (item_id, source, text) VALUES (?, ?, 'words')").run(id, source)
}

const jobs = (d: DatabaseSync) => d.prepare('SELECT * FROM jobs ORDER BY item_id, id').all()

test('the migration adds page and at to passages and keeps every passage id', () => {
  const d = atSchema6()
  add(d, 'a', 'note')
  d.exec(`
    INSERT INTO passages (id, user_id, item_id, kind, pos, text)
      VALUES (3, 'u', 'a', 'card', 0, 'zebra crossing'), (9, 'u', 'a', 'body', 1, 'spoken');
    INSERT INTO passage_words (rowid, owner, text) VALUES (3, 'u', 'zebra crossing'), (9, 'u', 'spoken');`)

  migrate(d, steps)

  assert.deepEqual(
    d
      .prepare('SELECT id, page, at FROM passages ORDER BY id')
      .all()
      .map(r => [r.id, r.page, r.at]),
    [
      [3, null, null],
      [9, null, null],
    ],
  )
  const found = d
    .prepare('SELECT p.id FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE passage_words MATCH ?')
    .all('zebra')
  assert.deepEqual(
    found.map(r => r.id),
    [3],
  )
})

test('an mcp key can be stored and existing keys keep their scope', () => {
  const d = atSchema6()
  const key = (id: string, scope: string) =>
    d
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, kind, name, scope, created_at, last_used_at, expires_at)
         VALUES (?, 'u', ?, 'key', 'N', ?, 'then', 'later', NULL)`,
      )
      .run(id, `hash-${id}`, scope)
  key('s', 'save')
  key('f', 'full')
  const all = () => d.prepare('SELECT * FROM sessions ORDER BY id').all()
  const before = all()

  migrate(d, steps)

  assert.deepEqual(all(), before)
  key('m', 'mcp')
  assert.throws(() => key('x', 'admin'), /CHECK/)
  assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'sessions_users'").get())
  d.exec("DELETE FROM users WHERE id = 'u'")
  assert.deepEqual(all(), [])
})

test('settings gain an empty floor', () => {
  const d = atSchema6()
  d.exec("INSERT INTO settings (user_id, llm) VALUES ('u', 'm')")

  migrate(d, steps)

  const r = d.prepare("SELECT llm, floor, floor_key, floor_items FROM settings WHERE user_id = 'u'").get()
  assert.deepEqual({ ...r }, { llm: 'm', floor: null, floor_key: null, floor_items: null })
})

test('every PDF item gets a waiting read job and other items do not', () => {
  const d = atSchema6()
  add(d, 'pdf', 'pdf', 'file')
  add(d, 'failed', 'pdf', 'file')
  add(d, 'waiting', 'pdf', 'file')
  add(d, 'running', 'pdf', 'file')
  add(d, 'deleted', 'pdf', 'file', 'now')
  add(d, 'page', 'link', 'page')
  add(d, 'note', 'note')
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, lease_until, reason, error)
    VALUES ('u', 'failed', 'read', 'file', 30, 'failed', 5, NULL, 'save', 'boom'),
           ('u', 'waiting', 'read', 'file', 30, 'waiting', 2, NULL, 'save', 'boom'),
           ('u', 'running', 'read', 'file', 30, 'running', 1, 99, 'save', NULL)`)

  migrate(d, steps)

  assert.deepEqual(
    jobs(d).map(j => [j.item_id, j.kind, j.lane, j.priority, j.state, j.reason, j.error]),
    [
      ['failed', 'read', 'file', 10, 'waiting', 'boot', null],
      ['pdf', 'read', 'file', 10, 'waiting', 'boot', null],
      ['running', 'read', 'file', 30, 'running', 'save', null],
      ['waiting', 'read', 'file', 30, 'waiting', 'save', 'boom'],
    ],
  )
})
