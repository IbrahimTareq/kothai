// 016 rebuilds items and jobs, for audio files and the job that transcribes.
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

test('every column of every item and job survives, with what hangs off them', () => {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 15))
  d.exec("INSERT INTO users (id, created_at) VALUES ('u', 'now')")
  const columns = (table: string) => d.prepare(`SELECT name, type FROM pragma_table_info('${table}')`).all()
  // Each column its own value, so that two swapped in the copy would show.
  const cells = columns('items').map((c, i) => {
    const own: Record<string, string> = { seq: '7', id: "'i'", user_id: "'u'", type: "'pdf'" }
    return own[String(c.name)] ?? (c.type === 'INTEGER' ? String(100 + i) : `'${c.name}'`)
  })
  d.exec(`INSERT INTO items VALUES (${cells});
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev) VALUES ('gone', 'u', 'link', 'T', 'n', 'n', 1);
    DELETE FROM items WHERE id = 'gone';
    INSERT INTO item_tags (user_id, item_id, pos, tag) VALUES ('u', 'i', 0, 'bread');
    INSERT INTO contents (item_id, source, text) VALUES ('i', 'file', 'words');
    INSERT INTO jobs (id, user_id, item_id, kind, lane, priority, state, attempts, run_after, lease_until, reason, error)
      VALUES (3, 'u', 'i', 'label', 'ai', 10, 'failed', 2, 5, 6, 'save', 'why');`)
  const all = (sql: string) =>
    d
      .prepare(sql)
      .all()
      .map(r => ({ ...r }))
  const read = () => ['items', 'item_tags', 'contents', 'jobs'].map(t => all(`SELECT * FROM ${t}`))
  const indexes = () =>
    all(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('items', 'jobs') AND sql IS NOT NULL ORDER BY name",
    )
  const [rows, before] = [read(), indexes()]

  migrate(d, steps.slice(0, 16))

  assert.deepEqual(read(), rows)
  assert.deepEqual(indexes(), before)
  d.exec("UPDATE items SET type = 'audio'; UPDATE jobs SET kind = 'transcribe', lane = 'audio'")
  assert.throws(() => d.exec("UPDATE items SET type = 'film'"), /CHECK/)
  d.exec(
    "INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev) VALUES ('new', 'u', 'link', 'T', 'n', 'n', 1)",
  )
  assert.equal(
    all("SELECT seq FROM items WHERE id = 'new'")[0].seq,
    9,
    'a deleted item’s number is not given out again',
  )
})
