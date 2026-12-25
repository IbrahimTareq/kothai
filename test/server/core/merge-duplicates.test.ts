// Cards that share a link, folded into the oldest: what a library saved twice
// before Kothai found the first card looks like afterwards.
import { test, beforeEach, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'

// Before anything imports config.ts, which freezes its paths at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-merge-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
const UPLOADS = path.join(DATA_DIR, 'uploads')
const BACKUPS = path.join(DATA_DIR, 'backups')
after(() => rmSync(DATA_DIR, { recursive: true, force: true }))

// Free space as statfs reports it, for the backup taken before a merge.
let freeBytes = 100 * 1024 ** 3
const realFs = await import('node:fs/promises')
mock.module('node:fs/promises', {
  exports: { ...realFs, statfs: async () => ({ bavail: freeBytes / 4096, bsize: 4096 }) },
})

// moveFiles as it is, unless a test asks it to fail on a given call; and
// isFileUsed, unless a test makes the clean-up after a merge fail.
let failOnCall = 0
let calls = 0
let cleanUpFails = false
const realFiles = await import('../../../apps/server/core/db/files.ts')
mock.module('../../../apps/server/core/db/files.ts', {
  exports: {
    ...realFiles,
    moveFiles: (...args: Parameters<typeof realFiles.moveFiles>) => {
      if (++calls === failOnCall) throw new Error('disk on fire')
      return realFiles.moveFiles(...args)
    },
    isFileUsed: (...args: Parameters<typeof realFiles.isFileUsed>) => {
      if (cleanUpFails) throw new Error('disk on fire')
      return realFiles.isFileUsed(...args)
    },
  },
})

const { setPictures, setThumb } = await import('../../../apps/server/core/db/files.ts')
const items = await import('../../../apps/server/core/db/items.ts')
const { addHighlight } = await import('../../../apps/server/core/db/annotations.ts')
const spaces = await import('../../../apps/server/core/db/spaces.ts')
const { trashedAtLink } = await import('../../../apps/server/core/db/links.ts')
const { trashItem } = await import('../../../apps/server/core/db/trash.ts')
const { currentRev, db } = await import('../../../apps/server/core/db/open.ts')
const { writeBackup } = await import('../../../apps/server/backups.ts')
const { mergeDuplicates } = await import('../../../apps/server/core/merge-duplicates.ts')
const merge = () => mergeDuplicates({ backUp: false })
const lib = await import('../../helpers/library.ts')
const { call } = await import('../../helpers/call.ts')

// What the merge reports at start, kept out of the test output.
let logged: string[] = []
mock.method(console, 'log', (line: string) => logged.push(line))

beforeEach(() => {
  logged = []
  lib.fresh()
  rmSync(UPLOADS, { recursive: true, force: true })
  mkdirSync(UPLOADS)
  rmSync(BACKUPS, { recursive: true, force: true })
  freeBytes = 100 * 1024 ** 3
  failOnCall = 0
  calls = 0
  cleanUpFails = false
})

const URL_A = 'https://example.com/story'
const onDisk = (name: string) => {
  writeFileSync(path.join(UPLOADS, name), name)
  return name
}
const uploads = () => readdirSync(UPLOADS).sort()
const backups = () => (existsSync(BACKUPS) ? readdirSync(BACKUPS) : [])
const live = (id: string) => items.getItem(lib.u, id)
const board = () => items.listItems(lib.u).map(i => i.id)
const space = (id: string) => spaces.get(lib.u, id)
const node = (id: string, itemId: string) => ({ id, type: 'item' as const, itemId, x: 0, y: 0, width: 10, height: 10 })

// An article whose two pictures are files of its own, linked from its Markdown.
function withArticle(id: string, words: string): string[] {
  const names = [onDisk(`inline-${id}-0.jpg`), onDisk(`inline-${id}-1.jpg`)]
  const ids = setPictures(lib.u, id, 'inline', names)
  items.setContent(lib.u, id, 'article', `${words}\n\n![a](/api/v1/files/${ids[0]})\n\n![b](/api/v1/files/${ids[1]})`)
  return ids
}

test('duplicates fold into the oldest card, which keeps its date and place', async () => {
  lib.save({ createdAt: '2024-01-01T00:00:00.000Z' })
  const oldest = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  lib.save({ createdAt: '2024-03-01T00:00:00.000Z' })
  const newer = lib.save({ url: `${URL_A}?utm_source=x`, createdAt: '2024-04-01T00:00:00.000Z' })
  const newest = lib.save({ url: URL_A, createdAt: '2024-05-01T00:00:00.000Z' })
  const before = board()

  assert.deepEqual(await merge(), { groups: 1, merged: 2 })
  assert.deepEqual(logged, ['[library] merged 2 cards that shared a link into 1'])

  assert.deepEqual(
    board(),
    before.filter(id => id !== newer.id && id !== newest.id),
  )
  assert.equal(live(oldest.id)?.createdAt, '2024-02-01T00:00:00.000Z')
  assert.equal(live(newer.id), null)
  assert.equal(live(newest.id), null)
})

test('a merged card keeps everything its duplicates had', async () => {
  const keeper = lib.save({ url: URL_A, tags: ['a'], note: 'mine', createdAt: '2024-01-01T00:00:00.000Z' })
  const loser = lib.save({
    url: URL_A,
    tags: ['b'],
    note: 'theirs',
    summary: 'what it says',
    createdAt: '2024-02-01T00:00:00.000Z',
  })
  const pictures = withArticle(loser.id, 'The whole story, at length.')
  setThumb(lib.u, loser.id, { name: onDisk(`thumb-${loser.id}.jpg`), ratio: 1.5 })
  const s = spaces.create(lib.u, { name: 'S' })
  spaces.addItems(lib.u, s.id, [loser.id])
  spaces.update(lib.u, s.id, { canvas: { nodes: [node('n1', loser.id)], edges: [] } })
  const files = uploads()

  await merge()

  const kept = live(keeper.id)
  assert.ok(kept)
  assert.deepEqual(kept.tags, ['a', 'b'])
  assert.equal(kept.note, 'mine\n\ntheirs')
  assert.equal(kept.summary, 'what it says')
  assert.equal(kept.content?.source, 'article')
  assert.match(kept.content?.text ?? '', /The whole story, at length\./)
  assert.equal(kept.thumb?.name, `thumb-${loser.id}.jpg`)
  assert.deepEqual(space(s.id)?.itemIds, [keeper.id])
  assert.deepEqual(space(s.id)?.canvas?.nodes, [node('n1', keeper.id)])
  for (const id of pictures) assert.equal((await call('GET', `/api/v1/files/${id}`)).status, 200)
  assert.equal(live(loser.id), null)
  assert.deepEqual(uploads(), files)
})

test('a merged card keeps the highlights of its duplicates, found again in its own text', async () => {
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  items.setContent(lib.u, keeper.id, 'article', 'A longer copy of the story, with the marked words further in.')
  const loser = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  items.setContent(lib.u, loser.id, 'article', 'marked words, and lost ones')
  addHighlight(lib.u, loser.id, 0, 12)
  addHighlight(lib.u, loser.id, 18, 27)
  const rev = live(keeper.id)?.rev ?? 0

  await merge()

  const kept = live(keeper.id)
  assert.deepEqual(
    kept?.highlights.map(h => [h.quote, h.start]),
    [
      ['marked words', kept?.content?.text.indexOf('marked words')],
      ['lost ones', null],
    ],
  )
  assert.ok((kept?.rev ?? 0) > rev)
})

test('highlights of two copies that overlap become one that spans them', async () => {
  const body = 'one two three four five'
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  items.setContent(lib.u, keeper.id, 'article', body)
  addHighlight(lib.u, keeper.id, 4, 13) // "two three"
  const loser = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  items.setContent(lib.u, loser.id, 'article', body)
  addHighlight(lib.u, loser.id, 8, 18) // "three four"

  await merge()

  assert.deepEqual(
    live(keeper.id)?.highlights.map(h => [h.quote, h.start, h.end]),
    [['two three four', 4, 18]],
  )
  const [row] = db().prepare('SELECT prefix, suffix FROM annotations').all()
  assert.deepEqual([row?.prefix, row?.suffix], ['one ', ' five'])
})

test('the longer text is kept, and a typed text is never replaced', async () => {
  const short = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  items.setContent(lib.u, short.id, 'page', 'short')
  const long = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  items.setContent(lib.u, long.id, 'page', 'a much longer page of words')
  const typed = lib.save({ url: 'https://example.com/note', createdAt: '2024-01-01T00:00:00.000Z' })
  items.setContent(lib.u, typed.id, 'typed', 'mine')
  const longer = lib.save({ url: 'https://example.com/note', createdAt: '2024-02-01T00:00:00.000Z' })
  withArticle(longer.id, 'an article far longer than the note')

  assert.deepEqual(await merge(), { groups: 2, merged: 2 })

  assert.deepEqual(live(short.id)?.content, { source: 'page', text: 'a much longer page of words' })
  assert.deepEqual(live(typed.id)?.content, { source: 'typed', text: 'mine' })
  // Its pictures went with the article that lost.
  assert.deepEqual(uploads(), [])
})

test('the losing copy’s files go once nothing uses them', async () => {
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  setThumb(lib.u, keeper.id, { name: onDisk('thumb-keeper.jpg'), ratio: null })
  const loser = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  setThumb(lib.u, loser.id, { name: onDisk('thumb-loser.jpg'), ratio: null })

  await merge()

  assert.equal(live(keeper.id)?.thumb?.name, 'thumb-keeper.jpg')
  assert.deepEqual(uploads(), ['thumb-keeper.jpg'])
})

test('links keyed by an older rule are found', async () => {
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  const raw = `${URL_A}?utm_source=x`
  const loser = lib.save({ url: raw, createdAt: '2024-02-01T00:00:00.000Z' })
  db().prepare('UPDATE items SET canonical_url = ? WHERE id = ?').run(raw, loser.id)

  assert.deepEqual(await merge(), { groups: 1, merged: 1 })
  assert.ok(live(keeper.id))
  assert.equal(live(loser.id), null)
})

test('a trashed link keyed by an older rule is keyed again, and never merged', async () => {
  const raw = `${URL_A}?utm_source=x`
  const gone = lib.save({ url: raw, createdAt: '2024-01-01T00:00:00.000Z' })
  db().prepare('UPDATE items SET canonical_url = ? WHERE id = ?').run(raw, gone.id)
  trashItem(lib.u, gone.id)
  const kept = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })

  assert.deepEqual(await merge(), { groups: 0, merged: 0 })
  assert.equal(trashedAtLink(lib.u, URL_A), gone.id)
  assert.ok(live(kept.id))
})

test('deleted cards and different links are left alone', async () => {
  const gone = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  items.deleteItem(lib.u, gone.id)
  const one = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  const other = lib.save({ url: 'https://example.com/other', createdAt: '2024-03-01T00:00:00.000Z' })

  assert.deepEqual(await merge(), { groups: 0, merged: 0 })
  assert.deepEqual(board().sort(), [one.id, other.id].sort())
})

test('a library with nothing to merge is unchanged', async () => {
  lib.save({ url: URL_A })
  lib.save({ content: 'a note' })
  const rev = currentRev()

  assert.deepEqual(await merge(), { groups: 0, merged: 0 })
  assert.equal(currentRev(), rev)
  assert.deepEqual(logged, [])
})

test('two typed copies keep both texts', async () => {
  const keeper = lib.save({ url: URL_A, note: 'a note', createdAt: '2024-01-01T00:00:00.000Z' })
  items.setContent(lib.u, keeper.id, 'typed', 'my first thoughts')
  const loser = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  items.setContent(lib.u, loser.id, 'typed', '  my second thoughts ')
  const same = lib.save({ url: URL_A, createdAt: '2024-03-01T00:00:00.000Z' })
  items.setContent(lib.u, same.id, 'typed', 'my first thoughts')

  await merge()

  const kept = live(keeper.id)
  assert.deepEqual(kept?.content, { source: 'typed', text: 'my first thoughts' })
  assert.equal(kept?.note, 'a note\n\nmy second thoughts')
})

test('a loser’s typed text replaces the keeper’s article', async () => {
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  withArticle(keeper.id, 'the page, which can be read again from the link')
  const loser = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  items.setContent(lib.u, loser.id, 'typed', 'mine')

  await merge()

  assert.deepEqual(live(keeper.id)?.content, { source: 'typed', text: 'mine' })
  // The article's pictures go with it: nothing links to them any more.
  assert.deepEqual(uploads(), [])
})

test('a library with duplicates is backed up before it is merged', async () => {
  lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })

  assert.deepEqual(await mergeDuplicates({ backUp: true }), { groups: 1, merged: 1 })
  assert.equal(backups().filter(f => /^before-merge-.+\.tar\.gz$/.test(f)).length, 1)
})

test('a library with nothing to merge is not backed up', async () => {
  lib.save({ url: URL_A })

  await mergeDuplicates({ backUp: true })
  assert.deepEqual(backups(), [])
})

test('with no room for the backup, nothing is merged', async () => {
  const one = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  const two = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  freeBytes = 0
  const error = mock.method(console, 'error', () => {})

  try {
    assert.deepEqual(await mergeDuplicates({ backUp: true }), { groups: 0, merged: 0 })
    assert.ok(live(one.id))
    assert.ok(live(two.id))
    assert.equal(error.mock.callCount(), 1)
    assert.match(String(error.mock.calls[0].arguments[1]), /disk space/)
  } finally {
    error.mock.restore()
  }
})

test('a clean-up that fails after the merge is saved leaves the merge reported, and says so', async () => {
  const keeper = lib.save({ url: URL_A, createdAt: '2024-01-01T00:00:00.000Z' })
  const copy = lib.save({ url: URL_A, createdAt: '2024-02-01T00:00:00.000Z' })
  setThumb(lib.u, copy.id, { name: onDisk('thumb-copy.jpg'), ratio: null })
  cleanUpFails = true
  const error = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(await merge(), { groups: 1, merged: 1 })
    assert.ok(live(keeper.id))
    assert.equal(live(copy.id), null)
    assert.equal(error.mock.callCount(), 1)
    assert.match(String(error.mock.calls[0].arguments[0]), /merged.*could not remove/i)
  } finally {
    error.mock.restore()
  }
})

test('a merge that fails part-way changes nothing', async () => {
  const a1 = lib.save({ url: URL_A, tags: ['a'], note: 'one', createdAt: '2024-01-01T00:00:00.000Z' })
  const a2 = lib.save({ url: URL_A, tags: ['b'], note: 'two', createdAt: '2024-02-01T00:00:00.000Z' })
  setThumb(lib.u, a2.id, { name: onDisk('thumb-a2.jpg'), ratio: null })
  const b1 = lib.save({ url: 'https://example.com/b', createdAt: '2024-01-01T00:00:00.000Z' })
  const b2 = lib.save({ url: 'https://example.com/b', createdAt: '2024-02-01T00:00:00.000Z' })
  setThumb(lib.u, b2.id, { name: onDisk('thumb-b2.jpg'), ratio: null })
  const s = spaces.create(lib.u, { name: 'S' })
  spaces.addItems(lib.u, s.id, [a2.id, b2.id])
  const ids = [a1.id, a2.id, b1.id, b2.id]
  const before = { cards: ids.map(live), space: space(s.id), files: uploads() }
  failOnCall = 2

  await assert.rejects(merge(), /disk on fire/)

  assert.deepEqual({ cards: ids.map(live), space: space(s.id), files: uploads() }, before)
})

test('a restored backup with duplicates is merged', async () => {
  const keeper = lib.save({ url: URL_A, note: 'mine', createdAt: '2024-01-01T00:00:00.000Z' })
  lib.save({ url: URL_A, note: 'theirs', createdAt: '2024-02-01T00:00:00.000Z' })
  const chunks: Buffer[] = []
  await writeBackup(
    new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk)
        done()
      },
    }),
  )
  lib.save({ url: 'https://example.com/after' })

  const res = await call('POST', '/api/v1/restore', Buffer.concat(chunks), {
    'Content-Type': 'application/octet-stream',
  })

  assert.equal(res.status, 200, res.text)
  const cards = items.listItems(lib.u)
  assert.deepEqual(
    cards.map(c => c.id),
    [keeper.id],
  )
  assert.equal(cards[0].note, 'mine\n\ntheirs')
  // The library it replaced is kept already; the one merged is the backup sent.
  assert.equal(backups().filter(f => f.startsWith('before-merge-')).length, 0)
})
