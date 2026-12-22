// 005 widens the jobs lane CHECK so a PDF's read job can run in its own lane.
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

const names = (d: DatabaseSync) =>
  d
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'jobs' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map(r => String(r.name))

test('005 keeps every job and lets a job into the file lane', () => {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 4))
  d.exec(`
    INSERT INTO users (id, created_at) VALUES ('u', 'now');
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev)
      VALUES ('a', 'u', 'pdf', 'A', 'now', 'now', 1), ('b', 'u', 'link', 'B', 'now', 'now', 2),
             ('c', 'u', 'link', 'C', 'now', 'now', 3);
    INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, run_after, lease_until, reason, error)
      VALUES ('u', 'a', 'label', 'ai', 10, 'waiting', 0, 0, NULL, 'save', NULL),
             ('u', 'b', 'fetch', 'web', 30, 'running', 1, 5, 99, 'save', NULL),
             ('u', 'c', 'fetch', 'web', 20, 'failed', 3, 7, NULL, 'boot', 'boom');`)
  const before = d.prepare('SELECT * FROM jobs ORDER BY id').all()
  const beforeIndexes = names(d)
  assert.throws(() =>
    d.exec(
      "INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason) VALUES ('u', 'a', 'read', 'file', 1, 'waiting', 'save')",
    ),
  )
  migrate(d, steps.slice(0, 5))
  assert.equal(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, '5')
  assert.deepEqual(d.prepare('SELECT * FROM jobs ORDER BY id').all(), before)
  assert.deepEqual(names(d), beforeIndexes)
  assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(), [])
  d.exec(
    "INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason) VALUES ('u', 'a', 'read', 'file', 1, 'waiting', 'save')",
  )
  assert.throws(() =>
    d.exec(
      "INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason) VALUES ('u', 'a', 'read', 'pdf', 1, 'running', 'save')",
    ),
  )
  // Deleting the item still takes its jobs along.
  d.exec("DELETE FROM items WHERE id = 'a'")
  assert.equal(d.prepare("SELECT count(*) AS n FROM jobs WHERE item_id = 'a'").get()?.n, 0)
})
