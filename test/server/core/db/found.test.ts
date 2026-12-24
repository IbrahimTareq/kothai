// What extraction finds in a save: the rows, what stays removed, and the schema
// they rest on.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _useMemoryDb, db, migrate, ownerId } from '../../../../apps/server/core/db/open.ts'
import { addItem, deleteItem } from '../../../../apps/server/core/db/items.ts'
import { liveFound, replaceFound } from '../../../../apps/server/core/db/found.ts'
import type { NewFound } from '../../../../apps/server/core/db/found.ts'
import { queue, PRIORITY } from '../../../../apps/server/core/db/jobs.ts'

let u = ''
let id = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
  id = addItem(u, { type: 'link', url: 'https://x/1', title: 'T' }).id
})

const find = (name: string, more: Partial<NewFound> = {}): NewFound => ({
  kind: 'place',
  name,
  city: null,
  details: {},
  seenIn: 'caption',
  frameAt: null,
  frameFile: null,
  ...more,
})
const columns = (table: string) =>
  db()
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map(r => r.name)
const names = () => liveFound(id).map(f => f.name)
const removeAll = () => db().exec("UPDATE found SET removed_at = 'now'")
const count = (table: string) => db().prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n

test('passages keep their columns and take the found kind', () => {
  for (const c of ['page', 'at', 'found_id']) assert.ok(columns('passages').includes(c), c)
  const [f] = replaceFound(u, id, [find('Al Baik')])
  const add = db().prepare(
    'INSERT INTO passages (user_id, item_id, kind, pos, text, found_id) VALUES (?, ?, ?, 0, ?, ?)',
  )
  add.run(u, id, 'highlight', 'h', null)
  add.run(u, id, 'found', 'Place: Al Baik', f.id)
  db().prepare('DELETE FROM found WHERE id = ?').run(f.id)
  assert.deepEqual(
    db()
      .prepare('SELECT kind FROM passages')
      .all()
      .map(r => r.kind),
    ['highlight'],
  )
})

test('migration drops described_at, adds extracted_at, and the jobs CHECK knows extract but not describe or slides', () => {
  assert.ok(columns('items').includes('extracted_at'))
  assert.ok(!columns('items').includes('described_at'))
  const add = db().prepare(
    "INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason) VALUES (?, ?, ?, 'ai', 1, 'waiting', 'save')",
  )
  for (const kind of ['describe', 'slides']) assert.throws(() => add.run(u, id, kind), /CHECK/)
  add.run(u, id, 'extract')
})

test('files accept the role frame', () => {
  db()
    .prepare("INSERT INTO files (id, user_id, item_id, role, name) VALUES ('f', ?, ?, 'frame', 'frame.jpg')")
    .run(u, id)
  assert.equal(count('files'), 1)
})

test('replaceFound stores finds in order and liveFound reads them back', () => {
  const details = { ingredients: ['7 dates'], steps: [] }
  const stored = replaceFound(u, id, [
    find('A', { city: 'Madinah' }),
    find('Nabidh', { kind: 'recipe', details, seenIn: 'video', frameAt: 3.5 }),
    find('C'),
  ])
  assert.deepEqual(stored, liveFound(id))
  assert.deepEqual(
    stored.map(f => [f.name, f.pos]),
    [
      ['A', 0],
      ['Nabidh', 1],
      ['C', 2],
    ],
  )
  assert.equal(stored[0].city, 'Madinah')
  assert.deepEqual(stored[1].details, details)
  assert.deepEqual(
    [stored[1].kind, stored[1].seenIn, stored[1].frameAt, stored[1].frameFile],
    ['recipe', 'video', 3.5, null],
  )
  replaceFound(u, id, [find('D')])
  assert.deepEqual(names(), ['D'])
})

test('replaceFound writes nothing for an item that is gone', () => {
  deleteItem(u, id)
  assert.deepEqual(replaceFound(u, id, [find('A')]), [])
  assert.equal(count('found'), 0)
})

test('a removed find is not added back, whatever its case or accents', () => {
  replaceFound(u, id, [find('Café Nabidh')])
  removeAll()
  replaceFound(u, id, [find('  CAFE   nabidh '), find('Other')])
  assert.deepEqual(names(), ['Other'])
  assert.equal(liveFound(id)[0].pos, 0)
  assert.deepEqual(
    db()
      .prepare('SELECT name FROM found WHERE removed_at IS NOT NULL')
      .all()
      .map(r => r.name),
    ['Café Nabidh'],
  )
})

test('the same name of another kind is not blocked', () => {
  replaceFound(u, id, [find('Grumpy Monkey')])
  removeAll()
  replaceFound(u, id, [find('Grumpy Monkey', { kind: 'book' })])
  assert.deepEqual(names(), ['Grumpy Monkey'])
})

test('deleting the item deletes its finds', () => {
  replaceFound(u, id, [find('A')])
  deleteItem(u, id)
  assert.equal(count('found'), 0)
})

test('queue puts extract in the ai lane', () => {
  queue(u, id, 'extract', { priority: PRIORITY.now, reason: 'save' })
  assert.equal(db().prepare("SELECT lane FROM jobs WHERE kind = 'extract'").get()?.lane, 'ai')
})

test('a library with waiting describe jobs and described pictures upgrades', () => {
  const dir = path.join(import.meta.dirname, '../../../../apps/server/core/db/migrations')
  const steps = readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => readFileSync(path.join(dir, f), 'utf8'))
  const d = new DatabaseSync(':memory:')
  d.exec('PRAGMA foreign_keys = ON')
  migrate(d, steps.slice(0, 10))
  d.exec(`
    INSERT INTO users (id, created_at) VALUES ('u', 'now');
    INSERT INTO items (id, user_id, type, title, created_at, updated_at, rev, described_at)
      VALUES ('a', 'u', 'link', 'T', 'now', 'now', 1, 'now');
    INSERT INTO files (id, user_id, item_id, role, name) VALUES ('f', 'u', 'a', 'thumb', 't.jpg');
    INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, reason)
      VALUES ('u', 'a', 'describe', 'ai', 30, 'waiting', 'save'), ('u', 'a', 'label', 'ai', 30, 'waiting', 'save');`)

  migrate(d, steps)

  const rows = (sql: string) =>
    d
      .prepare(sql)
      .all()
      .map(r => ({ ...r }))
  assert.deepEqual(rows('SELECT kind FROM jobs'), [{ kind: 'label' }])
  assert.deepEqual(rows('SELECT extracted_at FROM items'), [{ extracted_at: null }], 'described is not extracted')
  assert.deepEqual(rows('SELECT id, role FROM files'), [{ id: 'f', role: 'thumb' }])
})
