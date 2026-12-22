// 006 reads every old link once more, for the full copy saves now keep.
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

function atSchema5(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 5))
  d.exec("INSERT INTO users (id, created_at) VALUES ('u', 'now')")
  return d
}

const add = (
  d: DatabaseSync,
  id: string,
  canonical: string | null,
  source?: string,
  deletedAt: string | null = null,
) => {
  d.prepare(
    `INSERT INTO items (id, user_id, type, url, canonical_url, title, created_at, updated_at, rev, deleted_at, fetch_tries)
     VALUES (?, 'u', ?, ?, ?, 'T', 'now', 'now', 1, ?, 3)`,
  ).run(id, canonical ? 'link' : 'note', canonical && `https://${canonical}`, canonical, deletedAt)
  if (source) d.prepare("INSERT INTO contents (item_id, source, text) VALUES (?, ?, 'words')").run(id, source)
}

const jobs = (d: DatabaseSync) => d.prepare('SELECT * FROM jobs ORDER BY item_id, id').all()

test('006 queues one read for each old link, and none for posts, videos, notes or deleted cards', () => {
  const d = atSchema5()
  add(d, 'page', 'example.com/a', 'page')
  add(d, 'bare', 'example.com/b')
  add(d, 'article', 'example.com/c', 'article')
  add(d, 'typed', 'example.com/d', 'typed')
  add(d, 'instagram', 'instagram:abc')
  add(d, 'tiktok', 'tiktok:123', 'page')
  // Short links and photo posts keep the host form (links/canonical.ts).
  add(d, 'tiktok-t', 'tiktok.com/t/abc', 'page')
  add(d, 'tiktok-vm', 'vm.tiktok.com/abc')
  add(d, 'tiktok-vt', 'vt.tiktok.com/abc')
  add(d, 'youtube', 'youtube.com/watch?v=a', 'page')
  add(d, 'youtube-m', 'm.youtube.com/watch?v=b')
  add(d, 'youtube-music', 'music.youtube.com/watch?v=c')
  add(d, 'youtube-short', 'youtu.be/d')
  add(d, 'deleted', 'example.com/e', 'page', 'now')
  add(d, 'note', null)

  migrate(d, steps)

  assert.deepEqual(
    jobs(d).map(j => [j.item_id, j.user_id, j.kind, j.lane, j.priority, j.state, j.attempts, j.run_after, j.reason]),
    ['bare', 'page'].map(id => [id, 'u', 'fetch', 'web', 10, 'waiting', 0, 0, 'boot']),
  )
  assert.deepEqual(
    d
      .prepare('SELECT id FROM items WHERE fetch_tries = 0 ORDER BY id')
      .all()
      .map(r => r.id),
    ['bare', 'page'],
  )
})

test('006 leaves a fetch already waiting as it was', () => {
  const d = atSchema5()
  add(d, 'a', 'example.com/a')
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, run_after, reason, error)
    VALUES ('u', 'a', 'fetch', 'web', 30, 'waiting', 2, 99, 'save', 'boom')`)
  const before = jobs(d)

  migrate(d, steps)

  assert.deepEqual(jobs(d), before)
})

// A save cut off by the restart for the upgrade: reclaimExpired (db/jobs.ts) puts
// it back, and a waiting 'boot' job would have taken its place.
test('006 leaves a link whose fetch was running to that job', () => {
  const d = atSchema5()
  add(d, 'a', 'example.com/a')
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, lease_until, reason)
    VALUES ('u', 'a', 'fetch', 'web', 30, 'running', 1, 99, 'save')`)
  const before = jobs(d)

  migrate(d, steps)

  assert.deepEqual(jobs(d), before)
  assert.equal(d.prepare("SELECT fetch_tries FROM items WHERE id = 'a'").get()?.fetch_tries, 3)
})

// Kept beside the new one, it made "Try failed again" break the one-waiting
// index, and the card went on showing as failed after it had been read.
test('006 replaces a fetch that had failed', () => {
  const d = atSchema5()
  add(d, 'a', 'example.com/a')
  d.exec(`INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, attempts, reason, error)
    VALUES ('u', 'a', 'fetch', 'web', 30, 'failed', 5, 'save', 'boom')`)

  migrate(d, steps)

  assert.deepEqual(
    jobs(d).map(j => [j.state, j.reason, j.error]),
    [['waiting', 'boot', null]],
  )
})
