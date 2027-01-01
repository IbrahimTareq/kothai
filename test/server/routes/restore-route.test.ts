// POST /api/v1/restore — put a backup back in place of the library, while the
// server keeps running: one of its own, or any 1.4 made.
//
// Driven through a real listening server against a real on-disk database, in
// WAL mode like production. Every new-style backup used here is one the backup
// route itself produced.
import type { Item } from '../../../apps/server/core/db/items.ts'
import { test, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { jsonBody, listenOnLoopback, record, text } from '../../helpers/http.ts'
import { writeOldLibrary } from '../../helpers/old-library.ts'
import type { OldLibrary } from '../../helpers/old-library.ts'

// Before anything imports config.ts, which freezes its paths at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-restore-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
const UPLOADS = path.join(DATA_DIR, 'uploads')
// Unpacked archives go here rather than into DATA_DIR, whose listing the
// tests read to catch anything the restore left behind.
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), 'kothai-restore-scratch-'))

// The merge after a restore as it is, unless a test makes it fail.
let mergeFails = false
const realMerge = await import('../../../apps/server/core/merge-duplicates.ts')
mock.module('../../../apps/server/core/merge-duplicates.ts', {
  exports: {
    ...realMerge,
    mergeDuplicates: async (...args: Parameters<typeof realMerge.mergeDuplicates>) => {
      if (mergeFails) throw new Error('disk on fire')
      return realMerge.mergeDuplicates(...args)
    },
  },
})

const { db, libraryId, openLibrary, ownerId } = await import('../../../apps/server/core/db/open.ts')
const items = await import('../../../apps/server/core/db/items.ts')
const { setThumb } = await import('../../../apps/server/core/db/files.ts')
const jobs = await import('../../../apps/server/core/db/jobs.ts')
const { clearLibrary } = await import('../../../apps/server/core/db/library.ts')
const { moveLibrary } = await import('../../../apps/server/core/db/move.ts')
const passages = await import('../../../apps/server/core/db/passages.ts')
const spaces = await import('../../../apps/server/core/db/spaces.ts')
const chats = await import('../../../apps/server/core/db/chats.ts')
const settings = await import('../../../apps/server/core/db/settings.ts')
const { indexed } = await import('../../helpers/library.ts')
const { passagesFor } = await import('../../../apps/server/understand/passages.ts')
const { addHighlight } = await import('../../../apps/server/core/db/annotations.ts')
const { listTrash, setKept, trashItem } = await import('../../../apps/server/core/db/trash.ts')
const { restoreItem, wipeExpired } = await import('../../../apps/server/bringback/trash.ts')
const { initProvider } = await import('../../../apps/server/ai/index.ts')
const { provider } = await import('../../helpers/providers.ts')
const { createServer } = await import('../../../apps/server/router.ts')
// Signed in, as every request past the gate must be.
const { fetchSignedIn: fetch } = await import('../../helpers/call.ts')

// Restoring from the trash asks which models are on.
await initProvider({}, { load: () => provider() })
mkdirSync(UPLOADS)
openLibrary(path.join(DATA_DIR, 'library.db'))
const u = ownerId()
const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
  rmSync(SCRATCH, { recursive: true, force: true })
})

function empty() {
  clearLibrary(u)
  rmSync(UPLOADS, { recursive: true, force: true })
  mkdirSync(UPLOADS)
}
beforeEach(empty)

const add = (url: string, more: Partial<import('../../../apps/server/core/db/items.ts').NewItem> = {}) =>
  items.addItem(u, { type: 'link', url, title: url, ...more })
async function takeBackup(): Promise<Buffer> {
  const res = await fetch(`${BASE}/api/v1/backups/now`)
  assert.equal(res.status, 200)
  return Buffer.from(await res.arrayBuffer())
}
const restore = (body: Buffer, type = 'application/octet-stream') =>
  fetch(`${BASE}/api/v1/restore`, { method: 'POST', headers: { 'Content-Type': type }, body })
async function restored(body: Buffer) {
  const res = await restore(body)
  const answer = await jsonBody(res)
  assert.equal(res.status, 200, JSON.stringify(answer))
  return answer
}
const urls = () => items.listItems(u).map(i => i.url)

// Unpack an archive with the system tar, as someone with only the file would.
function unpack(archive: Buffer): string {
  const dir = mkdtempSync(path.join(SCRATCH, 'unpack-'))
  writeFileSync(path.join(dir, 'in.tar.gz'), archive)
  execFileSync('tar', ['-xzf', path.join(dir, 'in.tar.gz'), '-C', dir])
  return dir
}
// Plain ustar and COPYFILE_DISABLE, or macOS tar adds a pax header and ._
// entries — refused by the extractor before the database is ever looked at,
// which would pass a refusal test for the wrong reason.
function pack(dir: string): Buffer {
  const pictures = existsSync(path.join(dir, 'uploads')) ? readdirSync(path.join(dir, 'uploads')) : []
  const entries = [...readdirSync(dir).filter(f => f.endsWith('.db')), ...pictures.map(f => `uploads/${f}`)]
  const out = path.join(mkdtempSync(path.join(SCRATCH, 'pack-')), 'b.tar.gz')
  execFileSync('tar', ['--format=ustar', '-czf', out, '-C', dir, ...entries], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  return readFileSync(out)
}
function oldBackup(old: OldLibrary) {
  const dir = mkdtempSync(path.join(SCRATCH, 'old-'))
  const { file, uploads } = writeOldLibrary(dir, old)
  return { dir, file, uploads, archive: pack(dir) }
}

// Nothing the restore staged or set aside may outlive it.
const leftovers = () => readdirSync(DATA_DIR).filter(f => /^(restore-|uploads-|backup-)/.test(f))

test('items, spaces, chats and pictures come back as they were when the backup was taken', async () => {
  const at = '2026-01-01T00:00:00.000Z'
  const first = add('https://kept.example/1', { createdAt: at, tags: ['b', 'a'], note: 'mine', labelledAt: at })
  const second = add('https://kept.example/2', { createdAt: at })
  items.setContent(u, first.id, 'page', 'The article.')
  setThumb(u, first.id, { name: 'kept.png', ratio: 1.5 })
  writeFileSync(path.join(UPLOADS, 'kept.png'), 'kept')
  const parent = spaces.create(u, { name: 'Reading' })
  const child = spaces.create(u, { name: 'Later', parentId: parent.id, tags: ['a'] })
  spaces.removeItem(u, child.id, first.id)
  spaces.addItems(u, parent.id, [second.id])
  const card = items.getItem(u, first.id)
  assert.ok(card)
  chats.appendExchange(u, null, { text: 'what did I save?' }, { text: 'one link', sources: [card] })
  const look = () => ({
    items: items.selectItems(u, 'ORDER BY i.created_at DESC, i.seq DESC').map(({ rev, pending, ...i }) => i),
    spaces: spaces.all(u).map(({ covers, ...s }) => s),
    chats: chats.all(u),
  })
  const before = look()
  const backup = await takeBackup()

  empty()
  add('https://later.example')
  writeFileSync(path.join(UPLOADS, 'later.png'), 'later')

  const answer = await restored(backup)
  assert.deepEqual(answer.restored, { items: 2, spaces: 2, chats: 1 })
  assert.deepEqual(look(), before)
  assert.deepEqual(readdirSync(UPLOADS), ['kept.png'])
  assert.equal(readFileSync(path.join(UPLOADS, 'kept.png'), 'utf8'), 'kept')
  assert.deepEqual(leftovers(), [])
})

test('cards in the backup that share a link come back as one, and are counted as one', async () => {
  add('https://twice.example', { createdAt: '2024-01-01T00:00:00.000Z' })
  add('https://twice.example', { createdAt: '2024-02-01T00:00:00.000Z' })
  add('https://once.example')
  const backup = await takeBackup()
  empty()

  const answer = await restored(backup)
  assert.equal(items.listItems(u).length, 2)
  assert.deepEqual(answer.restored, { items: 2, spaces: 0, chats: 0 })
})

test('a merge that fails after the restore leaves the restore done, and says why in the log', async () => {
  add('https://twice.example', { createdAt: '2024-01-01T00:00:00.000Z' })
  add('https://twice.example', { createdAt: '2024-02-01T00:00:00.000Z' })
  const backup = await takeBackup()
  empty()
  add('https://replaced.example')
  mergeFails = true
  const error = mock.method(console, 'error', () => {})

  try {
    const answer = await restored(backup)
    assert.deepEqual(answer.restored, { items: 2, spaces: 0, chats: 0 })
  } finally {
    mergeFails = false
    error.mock.restore()
  }
  assert.deepEqual(urls(), ['https://twice.example', 'https://twice.example'])
  assert.deepEqual(
    error.mock.calls.map(c => c.arguments),
    [
      [
        '[library] could not merge cards that share a link: disk on fire; they stay as they are and the merge is tried again next start',
      ],
    ],
  )
  assert.deepEqual(leftovers(), [])
})

test('restoring a backup 1.4 made gives the library that moving it would', async () => {
  const at = '2026-02-02T00:00:00.000Z'
  const note = {
    id: 'a',
    url: 'https://x/1',
    title: 'A',
    tags: ['t'],
    mindNote: 'mine',
    article: 'Its article.',
    metaFetched: true,
    thumb: '/uploads/a.jpg',
    ai: { classify: true },
  }
  const { dir, file, uploads, archive } = oldBackup({
    notes: [note, { id: 'b', url: 'https://x/2' }],
    collections: [{ id: 's', name: 'S', itemIds: ['b', 'a'] }],
    chats: [
      {
        id: 'c',
        title: 'C',
        createdAt: at,
        updatedAt: at,
        messages: [{ ts: at, role: 'ai', text: 'x', sources: [{ ...note, createdAt: at, score: 1 }] }],
      },
    ],
    files: ['a.jpg'],
  })
  // All but what each library counts or names for itself.
  const stable = ({ rev, updatedAt, thumb, fetchedAt, labelledAt, ...i }: Item) => ({
    ...i,
    thumb: thumb?.name,
    done: [Boolean(fetchedAt), Boolean(labelledAt)],
  })
  add('https://replaced.example')
  await restored(archive)
  const here = {
    items: items.selectItems(u, 'ORDER BY i.seq').map(stable),
    spaces: spaces.all(u).map(s => [s.id, s.name, s.itemIds]),
    chats: chats.all(u).map(c => [c.id, c.messages[0].sources[0].thumb?.name]),
  }
  assert.ok(readFileSync(path.join(UPLOADS, 'a.jpg')))
  assert.deepEqual(indexed('text:article'), ['a'], 'and is found by its words at once')

  const live = path.join(DATA_DIR, 'library.db')
  db().close()
  try {
    moveLibrary(file, path.join(dir, 'library.db'), uploads)
    openLibrary(path.join(dir, 'library.db'))
    const v = ownerId()
    assert.deepEqual(here, {
      items: items.selectItems(v, 'ORDER BY i.seq').map(stable),
      spaces: spaces.all(v).map(s => [s.id, s.name, s.itemIds]),
      chats: chats.all(v).map(c => [c.id, c.messages[0].sources[0].thumb?.name]),
    })
    db().close()
  } finally {
    openLibrary(live)
  }
})

test("this install's settings and sign-in are kept: they describe this machine, not the library", async () => {
  settings.save(u, { models: { llm: 'when-backed-up' } })
  const backup = await takeBackup()
  settings.save(u, { models: { llm: 'on-this-machine' } })
  db().prepare('UPDATE users SET email = ?').run('me@example.com')
  await restored(backup)
  assert.equal(settings.get(u).llm, 'on-this-machine')
  assert.deepEqual(
    db()
      .prepare('SELECT id, email FROM users')
      .all()
      .map(r => ({ ...r })),
    [{ id: u, email: 'me@example.com' }],
  )
})

test('a library from another install becomes this one’s user’s', async () => {
  add('https://theirs.example')
  const dir = unpack(await takeBackup())
  const file = path.join(dir, 'library.db')
  const other = new DatabaseSync(file)
  other.exec(`PRAGMA foreign_keys = OFF; UPDATE users SET id = 'other';
    UPDATE items SET user_id = 'other'; UPDATE passages SET user_id = 'other'`)
  other.close()
  empty()
  await restored(pack(dir))
  assert.deepEqual(urls(), ['https://theirs.example'])
})

test('work that was still to do is queued again, and no model reads anything unasked', async () => {
  const done = add('https://x/1', { fetchedAt: 'x', labelledAt: 'x' })
  const half = add('https://x/2')
  const backup = await takeBackup()
  await restored(backup)
  const queued = (id: string) =>
    db()
      .prepare('SELECT kind, reason FROM jobs WHERE item_id = ? ORDER BY kind')
      .all(id)
      .map(r => `${r.kind} ${r.reason}`)
  assert.deepEqual(queued(done.id), ['index boot'])
  assert.deepEqual(queued(half.id), ['fetch boot', 'index boot'])
})

test('the index comes back too, vectors and all, so nothing is embedded again for nothing', async () => {
  for (const n of [1, 2]) {
    const { id } = add(`https://x/${n}`, { title: n === 1 ? 'Ouagadougou' : 'Zanzibar', note: '使用React开发' })
    const item = items.getItem(u, id)
    assert.ok(item)
    passages.replacePassages(u, id, passagesFor(item))
    for (const p of passages.withoutVector(id, 'm')) passages.saveVector(p, 'm', [n, p.text.length])
  }
  const vectors = () =>
    db()
      .prepare(
        'SELECT p.item_id, p.kind, hex(v.v) AS v FROM vectors v JOIN passages p ON p.id = v.passage_id ORDER BY 1, 2',
      )
      .all()
      .map(r => ({ ...r }))
  const before = vectors()
  assert.equal(before.length, 4)
  const backup = await takeBackup()
  empty()
  add('https://in-the-way.example')
  await restored(backup)
  assert.deepEqual(vectors(), before)
  assert.equal(indexed('text:react').length, 2, 'a word inside text written without spaces as well')
  const found = db()
    .prepare(
      "SELECT p.text FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE passage_words MATCH 'text:zanzibar'",
    )
    .all()
  assert.match(String(found[0]?.text), /Zanzibar/)
  assert.equal(found.length, 1)
})

const places = () =>
  db()
    .prepare("SELECT kind, page, at FROM passages WHERE kind = 'body'")
    .all()
    .map(r => [r.page, r.at])

test('where each passage is comes back with it', async () => {
  const { id } = add('https://x/1')
  passages.replacePassages(u, id, [{ kind: 'body', text: 'spoken', page: 2, at: 40 }])
  const backup = await takeBackup()
  empty()
  await restored(backup)
  assert.deepEqual(places(), [[2, 40]])
})

// The staged file is brought up to the current schema before it is copied from,
// so the copy can name columns the backup was made without.
// What 011 added, taken off a backup made now to make an older one: left on,
// the step that adds it cannot run again.
const BEFORE_EXTRACT = `DROP TABLE invites; DROP INDEX users_library; ALTER TABLE users DROP COLUMN library;
  ALTER TABLE settings DROP COLUMN backup_every; ALTER TABLE settings DROP COLUMN backup_weekday;
  ALTER TABLE settings DROP COLUMN backup_hour; ALTER TABLE settings DROP COLUMN backup_zone;
  ALTER TABLE settings DROP COLUMN backup_keep; ALTER TABLE spaces DROP COLUMN auto; DROP TABLE sorts;
  ALTER TABLE chat_messages DROP COLUMN show; DROP INDEX chats_by_item; ALTER TABLE chats DROP COLUMN item_id;
  ALTER TABLE items DROP COLUMN audio_url; ALTER TABLE items DROP COLUMN audio_seconds;
  ALTER TABLE items DROP COLUMN audio_note; ALTER TABLE items DROP COLUMN transcribed_at;
  ALTER TABLE settings DROP COLUMN speech; DROP TABLE shown; ALTER TABLE passages DROP COLUMN found_id; DROP TABLE found;
  ALTER TABLE items DROP COLUMN extracted_at; ALTER TABLE items ADD COLUMN described_at TEXT;`

test('a backup from before passages knew their place restores', async () => {
  const { id } = add('https://x/1')
  passages.replacePassages(u, id, [{ kind: 'body', text: 'spoken' }])
  const dir = unpack(await takeBackup())
  const d = new DatabaseSync(path.join(dir, 'library.db'))
  d.exec(`${BEFORE_EXTRACT} ALTER TABLE passages DROP COLUMN page; ALTER TABLE passages DROP COLUMN at;
    ALTER TABLE settings DROP COLUMN floor; ALTER TABLE settings DROP COLUMN floor_key;
    ALTER TABLE settings DROP COLUMN floor_items; DROP TABLE annotations;
    DROP INDEX items_trash; ALTER TABLE items DROP COLUMN trashed;
    ALTER TABLE items DROP COLUMN opened_at; ALTER TABLE items DROP COLUMN kept_at;
    ALTER TABLE items DROP COLUMN points; ALTER TABLE items DROP COLUMN pointed_at; UPDATE meta SET value = '6' WHERE key = 'schema'`)
  d.close()
  empty()
  await restored(pack(dir))
  assert.deepEqual(places(), [[null, null]])
})

test('an episode comes back with its audio and its transcript, and is not transcribed again', async () => {
  const { id } = add('https://show.example/1', { audioUrl: 'https://cdn.example/a.mp3', audioSeconds: 2400 })
  items.setContent(u, id, 'transcript', '[0:00] what was said')
  items.patchItem(u, id, { transcribedAt: 'then', audioNote: 'a note' })
  const backup = await takeBackup()
  empty()
  await restored(backup)
  const back = items.getItem(u, id)
  assert.deepEqual(
    [back?.audioUrl, back?.audioSeconds, back?.audioNote, back?.transcribedAt, back?.content?.source],
    ['https://cdn.example/a.mp3', 2400, 'a note', 'then', 'transcript'],
  )
})

// Deleted when it says, not now: a restore that began the thirty days again
// would otherwise look the same.
function trashAt(id: string, at: string) {
  trashItem(u, id)
  db().prepare('UPDATE items SET deleted_at = ? WHERE id = ?').run(at, id)
}

test('a backup with something in the trash restores, and it is still in the trash', async () => {
  const deletedAt = new Date(Date.now() - 5 * 86_400_000).toISOString()
  add('https://live.example')
  const { id } = add('https://trashed.example', { title: 'Ouagadougou', tags: ['b', 'a'] })
  items.setContent(u, id, 'article', 'The article.')
  addHighlight(u, id, 0, 3)
  setThumb(u, id, { name: 'trashed.png', ratio: 1 })
  writeFileSync(path.join(UPLOADS, 'trashed.png'), 'trashed')
  const space = spaces.create(u, { name: 'Reading' })
  spaces.addItems(u, space.id, [id])
  trashAt(id, deletedAt)
  // Wiped rather than trashed: its marker stays behind.
  items.deleteItem(u, add('https://wiped.example').id)
  const backup = await takeBackup()
  empty()

  const answer = await restored(backup)
  assert.deepEqual(answer.restored, { items: 1, spaces: 1, chats: 0 })
  assert.deepEqual(urls(), ['https://live.example'])
  assert.deepEqual(
    listTrash(u).map(i => [i.id, i.deletedAt]),
    [[id, deletedAt]],
  )
  assert.equal(db().prepare('SELECT count(*) AS n FROM items').get()?.n, 2)
  assert.deepEqual(spaces.get(u, space.id)?.itemIds, [])
  assert.equal(readFileSync(path.join(UPLOADS, 'trashed.png'), 'utf8'), 'trashed')

  const back = restoreItem(u, id)
  assert.equal(back?.content?.text, 'The article.')
  assert.deepEqual(back?.tags, ['b', 'a'])
  assert.deepEqual(
    back?.highlights.map(h => h.quote),
    ['The'],
  )
  assert.equal(back?.thumb?.name, 'trashed.png')
  assert.deepEqual(spaces.get(u, space.id)?.itemIds, [id])
  assert.deepEqual(indexed('text:ouagadougou'), [id])
})

test('a restore leaves what is in the trash alone, and housekeeping wipes it once its time is up', async () => {
  const link = 'https://twice.example'
  const save = (day: string, name: string) => {
    const card = add(link, { createdAt: `${day}T00:00:00.000Z`, title: 'Ouagadougou' })
    setThumb(u, card.id, { name, ratio: 1 })
    writeFileSync(path.join(UPLOADS, name), name)
    return card.id
  }
  // The oldest is the one a merge would keep, were the trash part of it.
  const id = save('2023-01-01', 'trashed.png')
  const first = save('2024-01-01', 'first.png')
  save('2024-02-01', 'second.png')
  trashAt(id, '2024-03-01T00:00:00.000Z')
  const backup = await takeBackup()
  empty()

  assert.deepEqual((await restored(backup)).restored, { items: 1, spaces: 0, chats: 0 })
  assert.deepEqual(
    items.listItems(u).map(i => i.id),
    [first],
  )
  assert.deepEqual(
    listTrash(u).map(i => i.id),
    [id],
  )
  assert.equal(db().prepare('SELECT count(*) AS n FROM jobs WHERE item_id = ?').get(id)?.n, 0)
  assert.equal(db().prepare('SELECT count(*) AS n FROM passages WHERE item_id = ?').get(id)?.n, 0)
  assert.deepEqual(indexed('text:ouagadougou'), [first])
  assert.ok(existsSync(path.join(UPLOADS, 'trashed.png')))

  await wipeExpired()
  assert.deepEqual(listTrash(u), [])
  assert.equal(existsSync(path.join(UPLOADS, 'trashed.png')), false)
})

test('opened and kept times survive a restore', async () => {
  const { id } = add('https://x/1')
  const [opened, kept] = ['2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z']
  db().prepare('UPDATE items SET opened_at = ? WHERE id = ?').run(opened, id)
  setKept(u, id, kept)
  const backup = await takeBackup()
  empty()
  await restored(backup)
  assert.deepEqual(
    { ...db().prepare('SELECT opened_at, kept_at FROM items WHERE id = ?').get(id) },
    {
      opened_at: opened,
      kept_at: kept,
    },
  )
})

test('a restore keeps which spaces Kothai adds to, and which saves it has sorted', async () => {
  const { id } = add('https://x/1')
  const sortedAt = '2026-12-26T00:00:00.000Z'
  items.patchItem(u, id, { sortedAt })
  spaces.create(u, { name: 'Coffee', auto: true })
  const backup = await takeBackup()
  empty()
  await restored(backup)
  assert.equal(items.getItem(u, id)?.sortedAt, sortedAt)
  assert.deepEqual(
    spaces.all(u).map(s => [s.name, s.auto]),
    [['Coffee', true]],
  )
})

test('a backup from before the trash still restores', async () => {
  add('https://live.example')
  items.deleteItem(u, add('https://deleted.example').id)
  const dir = unpack(await takeBackup())
  const d = new DatabaseSync(path.join(dir, 'library.db'))
  d.exec(`${BEFORE_EXTRACT} DROP INDEX items_trash; ALTER TABLE items DROP COLUMN trashed; ALTER TABLE items DROP COLUMN opened_at;
    ALTER TABLE items DROP COLUMN kept_at; UPDATE meta SET value = '9' WHERE key = 'schema'`)
  d.close()
  empty()
  assert.deepEqual((await restored(pack(dir))).restored, { items: 1, spaces: 0, chats: 0 })
  assert.deepEqual(urls(), ['https://live.example'])
  assert.deepEqual(listTrash(u), [])
})

test('the library being replaced is saved first, as a backup that can itself be restored', async () => {
  add('https://from-backup.example')
  const backup = await takeBackup()
  empty()
  add('https://about-to-be-replaced.example')
  const savedAs = text((await restored(backup)).savedAs)
  assert.match(savedAs, /^backups\/before-restore-.+\.tar\.gz$/)
  assert.deepEqual(urls(), ['https://from-backup.example'])
  await restored(readFileSync(path.join(DATA_DIR, savedAs)))
  assert.deepEqual(urls(), ['https://about-to-be-replaced.example'])
  assert.deepEqual(
    readdirSync(DATA_DIR).filter(f => f.endsWith('.tar.gz')),
    [],
    'kept in backups/, not loose beside the library',
  )
})

test('a bare database restores, old or new, and leaves the uploads on disk alone', async () => {
  add('https://new.example')
  const dir = unpack(await takeBackup())
  const { file } = oldBackup({ notes: [{ id: 'o', url: 'https://old.example' }] })
  writeFileSync(path.join(UPLOADS, 'current.png'), 'current')
  await restored(readFileSync(file))
  assert.deepEqual(urls(), ['https://old.example'])
  await restored(readFileSync(path.join(dir, 'library.db')))
  assert.deepEqual(urls(), ['https://new.example'])
  assert.deepEqual(readdirSync(UPLOADS), ['current.png'])
})

// Each refused while the library is still whole.
async function refuses(body: Buffer, why: RegExp) {
  const { id } = add('https://still-here.example')
  writeFileSync(path.join(UPLOADS, 'current.png'), 'current')
  const library = libraryId()
  const res = await restore(body)
  const answer = await jsonBody(res)
  assert.equal(res.status, 400)
  assert.equal(answer.code, 'bad_backup')
  assert.match(text(answer.error), why)
  assert.ok(items.getItem(u, id))
  assert.equal(libraryId(), library)
  assert.ok(readdirSync(UPLOADS).includes('current.png'))
  assert.deepEqual(leftovers(), [])
}

test('a file that is not a backup is refused, and the library is untouched', async () => {
  await refuses(Buffer.from('this is not a backup'), /not a Kothai backup/)
})

test('an archive whose database is damaged is refused before anything is replaced', async () => {
  for (const name of ['library.db', 'kothai.db']) {
    const dir = mkdtempSync(path.join(SCRATCH, 'damaged-'))
    writeFileSync(path.join(dir, name), Buffer.alloc(8192, 7))
    await refuses(pack(dir), /damaged|could not be moved/)
  }
})

test('an old backup with a field nobody mapped is refused, and the field is named', async () => {
  await refuses(oldBackup({ notes: [{ id: 'a', url: 'https://x/1', mood: 'good' }] }).archive, /mood/)
})

test('a backup from a newer Kothai is refused with the reason', async () => {
  const dir = unpack(await takeBackup())
  const d = new DatabaseSync(path.join(dir, 'library.db'))
  d.exec("UPDATE meta SET value = '99' WHERE key = 'schema'")
  d.close()
  await refuses(pack(dir), /newer version of Kothai/)
})

test('spaces nested in a loop are refused, in a new backup as in an old one', async () => {
  spaces.create(u, { name: 'A' })
  spaces.create(u, { name: 'B' })
  const dir = unpack(await takeBackup())
  const d = new DatabaseSync(path.join(dir, 'library.db'))
  // Each the other's parent: walking up from either would never end.
  d.exec('UPDATE spaces SET parent_id = (SELECT id FROM spaces o WHERE o.id <> spaces.id)')
  d.close()
  await refuses(pack(dir), /loop/)
  await refuses(oldBackup({ collections: [{ id: 'a', parentId: 'a' }] }).archive, /loop/)
})

test('a cross-site form cannot restore: the body must be sent as application/octet-stream', async () => {
  // Checked by the route itself, not only the password gate: without a
  // password nothing else stands between another site and this endpoint, and
  // text/plain is a type a page can POST cross-origin with no preflight.
  const backup = await takeBackup()
  add('https://still-here.example')
  assert.equal((await restore(backup, 'text/plain')).status, 415)
  assert.deepEqual(urls(), ['https://still-here.example'])
})

test('two restores at once: the second is refused, and a later one is not', async () => {
  const backup = await takeBackup()
  const codes = await Promise.all([restore(backup), restore(backup)].map(async r => (await r).status))
  assert.deepEqual(codes.sort(), [200, 409])
  await restored(backup)
})

test('a client from before a restore, or a wipe, is told to start afresh', async () => {
  const feed = async (since?: string) =>
    record(await (await fetch(`${BASE}/api/v1/changes${since ? `?since=${since}` : ''}`)).json())
  const backup = await takeBackup()
  let cursor = String((await feed()).cursor)
  assert.notEqual((await feed(cursor)).resync, true)
  await restored(backup)
  assert.equal((await feed(cursor)).resync, true)
  cursor = String((await feed()).cursor)
  const wiped = await fetch(`${BASE}/api/v1/wipe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'DELETE' }),
  })
  assert.equal(wiped.status, 200)
  assert.equal((await feed(cursor)).resync, true)
})

test('a job that was running for the replaced library changes nothing in the restored one', async () => {
  const { id } = add('https://x/1')
  const backup = await takeBackup()
  jobs.queue(u, id, 'fetch', { priority: 30, reason: 'save' })
  const job = jobs.claim('web', Date.now())
  assert.ok(job)
  await restored(backup)
  assert.equal(
    jobs.finish(job, () => items.patchItem(u, id, { title: 'late' })),
    false,
  )
  assert.equal(items.getItem(u, id)?.title, 'https://x/1')
})

test('a backup whose pictures point outside uploads is refused', async () => {
  const { id } = add('https://x/1')
  setThumb(u, id, { name: 'a.jpg', ratio: 1 })
  const dir = unpack(await takeBackup())
  for (const name of ['../credentials.json', 'sub/a.jpg', '..', '']) {
    const d = new DatabaseSync(path.join(dir, 'library.db'))
    d.prepare('UPDATE files SET name = ?').run(name)
    d.close()
    await refuses(pack(dir), /picture/)
  }
})

test('removing a file never reaches outside uploads', async () => {
  const { removeUnused } = await import('../../../apps/server/core/uploads.ts')
  const outside = path.join(DATA_DIR, 'credentials.json')
  writeFileSync(outside, '{}')
  await removeUnused(['../credentials.json'])
  assert.ok(existsSync(outside))
})

test("the week's picks come back with a backup", async () => {
  const { thisWeek } = await import('../../../apps/server/bringback/weekly.ts')
  const { removeItem } = await import('../../../apps/server/core/remove-item.ts')
  const old = '2026-01-01T00:00:00.000Z'
  const now = Date.parse('2026-12-23T12:00:00.000Z')
  const labelledAt = old
  for (let i = 0; i < 30; i++) add(`https://new/${i}`, { labelledAt, createdAt: '2026-12-20T00:00:00.000Z' })
  const pairs = ['a', 'b', 'c'].map(n => {
    const tags = [`${n}1`, `${n}2`]
    return {
      pick: add(`https://old/${n}`, { labelledAt, tags, createdAt: old }).id,
      why: add(`https://why/${n}`, { labelledAt, tags, createdAt: '2026-12-22T00:00:00.000Z' }).id,
    }
  })
  const seen = () => thisWeek(u, now).picks.map(p => [p.item.id, p.because?.id ?? null])
  assert.deepEqual(
    seen(),
    pairs.map(p => [p.pick, p.why]),
  )
  // Gone for good, a pick is left out, and a reason leaves its pick with none.
  await removeItem(u, pairs[0].pick)
  await removeItem(u, pairs[1].why)
  const backup = await takeBackup()
  empty()
  await restored(backup)
  assert.deepEqual(seen(), [
    [pairs[1].pick, null],
    [pairs[2].pick, pairs[2].why],
  ])
  // The place left free is filled. By count and not by place, it was given one
  // already taken, and the row failed for the rest of the week.
  const tags = ['d1', 'd2']
  const late = add('https://old/d', { labelledAt, tags, createdAt: old }).id
  const why = add('https://why/d', { labelledAt, tags, createdAt: '2026-12-22T00:00:00.000Z' }).id
  assert.deepEqual(seen(), [
    [pairs[1].pick, null],
    [pairs[2].pick, pairs[2].why],
    [late, why],
  ])
})

test('a chat about one save comes back on it, and on none when that save is gone', async () => {
  const kept = add('https://kept.example')
  const gone = add('https://gone.example')
  const on = (text: string, id: string) => chats.appendExchange(u, null, { text }, { text: 'a' }, id).id
  const [a, b] = [on('one', kept.id), on('two', gone.id)]
  // As an older Kothai, or a hand, could leave it.
  items.deleteItem(u, gone.id)
  db().prepare('UPDATE chats SET item_id = ? WHERE id = ?').run(gone.id, b)
  const backup = await takeBackup()
  empty()
  await restored(backup)
  assert.deepEqual([chats.get(u, a)?.item?.id, chats.get(u, b)?.item], [kept.id, null])
})
