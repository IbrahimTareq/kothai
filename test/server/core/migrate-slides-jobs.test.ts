// 009 removes the job that fetched a post's slides when it was opened.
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

test('waiting and failed slides jobs are removed, and no other job', () => {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 8))
  d.exec(`
    INSERT INTO users (id, created_at) VALUES ('u', 'now');
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev)
      VALUES ('a', 'u', 'link', 'T', 'now', 'now', 1), ('b', 'u', 'link', 'T', 'now', 'now', 2);
    INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason)
      VALUES ('u', 'a', 'slides', 'instagram', 40, 'waiting', 'save'), ('u', 'b', 'slides', 'instagram', 40, 'failed', 'save'),
        ('u', 'a', 'fetch', 'instagram', 30, 'waiting', 'save'), ('u', 'b', 'index', 'ai', 30, 'failed', 'save');`)

  migrate(d, steps)

  assert.deepEqual(
    d
      .prepare('SELECT item_id, kind, state FROM jobs ORDER BY id')
      .all()
      .map(r => ({ ...r })),
    [
      { item_id: 'a', kind: 'fetch', state: 'waiting' },
      { item_id: 'b', kind: 'index', state: 'failed' },
    ],
  )
})
