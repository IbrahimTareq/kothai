// 013 lets an item's text be a transcript, which rebuilds the contents table.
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

test('every text, highlight and vector survives, and old captions stay captions', () => {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 12))
  d.exec("INSERT INTO users (id, created_at) VALUES ('u', 'now')")
  const sources = ['page', 'captions', 'typed', 'article', 'file']
  for (const s of sources)
    d.exec(`INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev) VALUES ('${s}', 'u', 'video', 'T', 'now', 'now', 1);
      INSERT INTO contents (item_id, source, text, fetched_at) VALUES ('${s}', '${s}', 'words of ${s}', 'then');`)
  d.exec(`INSERT INTO annotations (id, user_id, item_id, quote, prefix, suffix, start, "end", created_at)
      VALUES ('h', 'u', 'article', 'words', '', '', 0, 5, 'now');
    INSERT INTO passages (id, user_id, item_id, kind, pos, text) VALUES (7, 'u', 'captions', 'body', 0, 'words');
    INSERT INTO vectors (user_id, model, passage_id, v) VALUES ('u', 'm', 7, x'00');`)
  const all = (sql: string) =>
    d
      .prepare(sql)
      .all()
      .map(r => ({ ...r }))
  const read = () => [
    all('SELECT * FROM contents ORDER BY item_id'),
    all('SELECT * FROM annotations'),
    all('SELECT * FROM vectors'),
  ]
  const before = read()

  migrate(d, steps.slice(0, 13))

  assert.equal(before[0].length, sources.length)
  assert.deepEqual(read(), before)
  d.exec("UPDATE contents SET source = 'transcript' WHERE item_id = 'captions'")
  assert.throws(() => d.exec("UPDATE contents SET source = 'video' WHERE item_id = 'captions'"), /CHECK/)
})
