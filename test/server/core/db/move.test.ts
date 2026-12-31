// An existing library moved into the new database: everything arrives, or
// nothing changes and the reason is said.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { db, openLibrary, ownerId, _useMemoryDb } from '../../../../apps/server/core/db/open.ts'
import { moveLibrary, MoveError } from '../../../../apps/server/core/db/move.ts'
import type { MoveReport } from '../../../../apps/server/core/db/move.ts'
import * as items from '../../../../apps/server/core/db/items.ts'
import * as spaces from '../../../../apps/server/core/db/spaces.ts'
import * as chats from '../../../../apps/server/core/db/chats.ts'
import * as settings from '../../../../apps/server/core/db/settings.ts'
import { summariseUsage } from '../../../../apps/server/core/db/usage.ts'
import { writeOldLibrary } from '../../../helpers/old-library.ts'
import type { OldLibrary } from '../../../helpers/old-library.ts'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'kothai-move-'))
})
afterEach(() => {
  _useMemoryDb()
  rmSync(dir, { recursive: true, force: true })
})

const target = () => path.join(dir, 'library.db')
function move(old: OldLibrary): { u: string; report: MoveReport } {
  const { file, uploads } = writeOldLibrary(dir, old)
  const report = moveLibrary(file, target(), uploads)
  openLibrary(target())
  return { u: ownerId(), report }
}
const refused = (old: OldLibrary, why: RegExp) => {
  const { file, uploads } = writeOldLibrary(dir, old)
  const before = readFileSync(file)
  assert.throws(
    () => moveLibrary(file, target(), uploads),
    (e: unknown) => {
      if (!(e instanceof MoveError)) throw e
      assert.match(e.message, why)
      return true
    },
  )
  assert.deepEqual(readdirSync(dir).sort(), ['kothai.db', 'uploads'], 'nothing half-made is left')
  assert.deepEqual(readFileSync(file), before)
}
function moved(u: string, id: string) {
  const item = items.getItem(u, id)
  assert.ok(item, `${id} did not arrive`)
  return item
}
const jobsOf = (id: string) =>
  db()
    .prepare('SELECT kind FROM jobs WHERE item_id = ? ORDER BY kind')
    .all(id)
    .map(r => r.kind)

const FULL = {
  id: 'full',
  createdAt: '2024-05-06T07:08:09.000Z',
  importedAt: '2025-01-01T00:00:00.000Z',
  type: 'video',
  category: 'Travel',
  title: 'A title',
  summary: 'A summary',
  tags: ['lisbon', 'machine learning'],
  content: 'https://example.com/a?b=1',
  url: 'https://example.com/a?b=1',
  account: 'someone',
  mindNote: 'my own words',
  pending: true,
  metaFetched: true,
  metaTries: 2,
  metaNextTry: 5,
  siteTitle: 'Site title',
  siteDesc: 'Site text',
  siteName: 'Example',
  article: 'The whole article.',
  thumb: '/uploads/meta-full.jpg',
  thumbRatio: 1.5,
  thumbSrc: 'https://example.com/later.jpg',
  thumbDescription: '<think>hmm</think>A red door',
  slides: ['/uploads/meta-full-0.jpg', '/uploads/meta-full-1.jpg'],
  slidesFetched: true,
  ai: {
    classify: true,
    embed: true,
    thumbVision: true,
    captions: true,
    igReclassified: true,
    tagsEdited: true,
    embedRecipe: 'v2',
  },
  unavailable: true,
  unavailableAt: 'x',
  availabilityCheckedAt: 'x',
  dueDate: null,
  image: null,
  seed: 4,
}

test('every field of a note arrives', () => {
  const { u, report } = move({
    notes: [FULL],
    files: ['meta-full.jpg', 'meta-full-0.jpg', 'meta-full-1.jpg', 'stray.jpg'],
  })
  const { updatedAt, rev, fetchedAt, extractedAt, labelledAt, slidesCheckedAt, thumb, slides, ...rest } = moved(
    u,
    'full',
  )
  assert.deepEqual(rest, {
    id: 'full',
    createdAt: '2024-05-06T07:08:09.000Z',
    importedAt: '2025-01-01T00:00:00.000Z',
    type: 'video',
    category: 'Travel',
    title: 'A title',
    summary: 'A summary',
    tags: ['lisbon', 'machine learning'],
    tagsEdited: true,
    url: 'https://example.com/a?b=1',
    account: 'someone',
    note: 'my own words',
    siteTitle: 'Site title',
    siteText: 'Site text',
    siteName: 'Example',
    imageText: 'A red door',
    imageSource: 'https://example.com/later.jpg',
    points: '',
    pointedAt: null,
    audioUrl: null,
    audioSeconds: null,
    audioNote: null,
    transcribedAt: null,
    glancedAt: null,
    likely: null,
    sortedAt: null,
    highlights: [],
    found: [],
    fetchTries: 2,
    content: { source: 'page', text: 'The whole article.' },
    typed: null,
    pending: false,
    clientId: null,
    original: null,
    problem: null,
  })
  assert.ok(fetchedAt && labelledAt && slidesCheckedAt && updatedAt && rev)
  assert.equal(extractedAt, null, '1.4’s picture text was never an extraction')
  assert.deepEqual([thumb?.name, thumb?.ratio], ['meta-full.jpg', 1.5])
  assert.deepEqual(
    slides.map(s => s.name),
    ['meta-full-0.jpg', 'meta-full-1.jpg'],
  )
  assert.deepEqual([report.items, report.tags, report.files, report.missingFiles, report.extraFiles], [1, 2, 3, [], 1])
})

test('a bare note arrives with nothing marked done, and its work is queued', () => {
  const { u, report } = move({ notes: [{ id: 'bare', url: 'https://example.com/b', title: 'b', ai: undefined }] })
  const item = moved(u, 'bare')
  assert.deepEqual(
    [item.fetchedAt, item.extractedAt, item.labelledAt, item.slidesCheckedAt, item.tagsEdited, item.content],
    [null, null, null, null, false, null],
  )
  assert.deepEqual([report.neverFetched, report.neverLabelled], [1, 1])
  assert.deepEqual(jobsOf('bare'), ['fetch', 'index'], 'and no model reads it until the person says so')
})

test('a picture still owed is queued; a fetch that used up its tries is not', () => {
  move({
    notes: [
      { id: 'owed', url: 'https://x/1', metaFetched: true, thumbSrc: 'https://x/p.jpg' },
      { id: 'spent', url: 'https://www.instagram.com/p/a/', metaTries: 5 },
    ],
  })
  assert.deepEqual(jobsOf('owed'), ['image', 'index'])
  assert.deepEqual(jobsOf('spent'), ['index'])
})

test('notes keep the order they were added in, ties included', () => {
  const { u } = move({ notes: ['a', 'b', 'c'].map(id => ({ id, url: `https://x/${id}` })) })
  assert.deepEqual(
    items.listItems(u).map(i => i.id),
    ['c', 'b', 'a'],
  )
})

test('the old image and text types become what a fresh save would be', () => {
  const { u, report } = move({
    notes: [
      { id: 'reel', type: 'image', url: 'https://www.instagram.com/reel/a/' },
      { id: 'clip', type: 'text', url: 'https://www.tiktok.com/@a/video/1' },
      { id: 'words', type: 'text', url: null, content: 'a note about myself' },
    ],
  })
  assert.deepEqual([moved(u, 'reel').type, moved(u, 'clip').type, moved(u, 'words').type], ['link', 'video', 'link'])
  assert.deepEqual([report.retyped, report.noLink], [3, 1])
})

test('typed text is kept, along with an article fetched for the same note', () => {
  const { u } = move({
    notes: [
      { id: 'words', type: 'text', content: 'a note about myself' },
      { id: 'both', url: 'https://x/1', content: 'see https://x/1', article: 'Its article' },
    ],
  })
  assert.deepEqual(moved(u, 'words').content, { source: 'typed', text: 'a note about myself' })
  assert.deepEqual(moved(u, 'both').content, { source: 'typed', text: 'see https://x/1\n\nIts article' })
})

test('a pasted image from before Kothai saved links only becomes the thumbnail', () => {
  const { u } = move({
    notes: [{ id: 'pic', type: 'image', content: '', image: '/uploads/pasted.png' }],
    files: ['pasted.png'],
  })
  assert.equal(moved(u, 'pic').thumb?.name, 'pasted.png')
})

test('an account held only in an imported title is read out of it, as 1.4 did on every start', () => {
  const { u } = move({ notes: [{ id: 'a', url: 'https://www.instagram.com/p/a/', title: '@some.one · Post' }] })
  assert.equal(moved(u, 'a').account, 'some.one')
})

test('an Instagram caption that arrived after labelling leaves the item to be labelled again', () => {
  const ig = { url: 'https://www.instagram.com/p/a/', metaFetched: true, siteDesc: 'a caption' }
  const { u } = move({
    notes: [
      { id: 'late', ...ig, ai: { classify: true } },
      { id: 'seen', ...ig, ai: { classify: true, igReclassified: true } },
      { id: 'bare', ...ig, siteDesc: null, ai: { classify: true } },
    ],
  })
  assert.equal(moved(u, 'late').labelledAt, null)
  assert.ok(moved(u, 'seen').labelledAt)
  assert.ok(moved(u, 'bare').labelledAt)
})

test('a YouTube video whose captions were never asked for is fetched again', () => {
  const yt = { url: 'https://www.youtube.com/watch?v=abcdefghijk', metaFetched: true }
  const { u } = move({
    notes: [
      { id: 'unasked', ...yt },
      { id: 'none', ...yt, ai: { captions: true } },
      { id: 'has', ...yt, article: 'what was said' },
    ],
  })
  assert.equal(moved(u, 'unasked').fetchedAt, null)
  assert.ok(moved(u, 'none').fetchedAt)
  assert.deepEqual(moved(u, 'has').content, { source: 'captions', text: 'what was said' })
})

test('spaces keep members, hand removals, nesting, rules and canvas', () => {
  const canvas = { nodes: [{ id: 'n', type: 'text', text: 'hi', x: 0, y: 0, width: 1, height: 1 }], edges: [] }
  const { u, report } = move({
    notes: ['a', 'b', 'c'].map(id => ({ id, url: `https://x/${id}` })),
    collections: [
      { id: 'child', name: 'Child', parentId: 'parent', itemIds: ['c', 'a'], removedIds: ['b'], tags: ['t'], canvas },
      { id: 'parent', name: 'Parent', description: 'all of it', itemIds: ['a', 'gone'] },
    ],
  })
  assert.deepEqual(
    spaces.all(u).map(s => s.id),
    ['parent', 'child'],
    'newest first, as before',
  )
  const { covers, ...child } = spaces.all(u)[1]
  assert.deepEqual(child, {
    id: 'child',
    createdAt: '2026-01-01T00:00:00.000Z',
    name: 'Child',
    parentId: 'parent',
    tags: ['t'],
    itemIds: ['c', 'a'],
    removedIds: ['b'],
    count: 2,
    auto: false,
    canvas,
  })
  assert.equal(spaces.get(u, 'parent')?.description, 'all of it')
  assert.deepEqual(report.spaces, [
    { name: 'Child', members: 2, removed: 1 },
    { name: 'Parent', members: 1, removed: 0 },
  ])
  assert.equal(report.ghostMembers, 1)
})

test('spaces nested in a loop, or in one that is not there, are refused', () => {
  refused(
    {
      collections: [
        { id: 'a', parentId: 'b' },
        { id: 'b', parentId: 'a' },
      ],
    },
    /loop/,
  )
  rmSync(path.join(dir, 'kothai.db'))
  refused({ collections: [{ id: 'a', parentId: 'nowhere' }] }, /loop|not hold/)
})

test('chats keep their order, and old sources read /uploads/x.jpg as a file', () => {
  const at = '2026-02-02T00:00:00.000Z'
  const cite = (n: Record<string, unknown>) => ({
    ...FULL,
    slides: undefined,
    score: 0.5,
    ...n,
  })
  const chat = (id: string, sources: unknown[]) => ({
    id,
    title: `Chat ${id}`,
    createdAt: at,
    updatedAt: at,
    messages: [
      { ts: at, role: 'user', text: 'q', image: '/uploads/asked.png' },
      { ts: at, role: 'ai', text: 'a', sources },
    ],
  })
  const { u, report } = move({
    notes: [FULL],
    chats: [
      chat('first', [cite({})]),
      chat('second', [cite({ id: 'deleted', type: 'text', content: 'typed', url: null, thumb: '/uploads/kept.jpg' })]),
    ],
    files: ['meta-full.jpg', 'meta-full-0.jpg', 'meta-full-1.jpg', 'asked.png', 'kept.jpg'],
  })
  assert.deepEqual(
    chats.list(u).chats.map(c => [c.id, c.title, c.updatedAt, c.questions]),
    [
      ['second', 'Chat second', at, 1],
      ['first', 'Chat first', at, 1],
    ],
  )
  const [asked, answer] = chats.get(u, 'first')?.messages ?? []
  assert.deepEqual([asked.text, asked.image?.name, asked.createdAt], ['q', 'asked.png', at])
  const [source] = answer.sources
  assert.equal(source.thumb?.id, moved(u, 'full').thumb?.id, 'the item’s own file, not a copy')
  assert.deepEqual(
    [source.title, source.siteText, source.note, source.score],
    ['A title', 'Site text', 'my own words', 0.5],
  )
  const [gone] = chats.get(u, 'second')?.messages[1].sources ?? []
  assert.deepEqual([gone.type, gone.typed, gone.thumb?.name], ['link', 'typed', 'kept.jpg'])
  assert.deepEqual([report.chats, report.messages, report.orphanSources], [2, 4, 1])
})

test('settings, the switch for backups and the usage record come along', () => {
  const { u } = move({
    settings: { remote_llm: 'gpt', remote_embed: 'emb', remote_vision: 'vis', residency_vision: 'off', backups: 0 },
    usage: 3,
  })
  assert.deepEqual(
    settings.get(u),
    { llm: 'gpt', embed: 'emb', vision: '', speech: '' },
    'a role switched off stays off',
  )
  assert.equal(settings.isConfigured(u), true)
  assert.equal(settings.backups(u).enabled, false)
  assert.equal(summariseUsage(u, 0).totals.calls, 3)
  assert.equal(summariseUsage(u, 0).totals.costUsd, 1.5)
})

test('an install with model names from before first run existed counts as set up', () => {
  const { u } = move({ settings: { configured: 0, remote_llm: 'gpt' } })
  assert.equal(settings.isConfigured(u), true)
})

test('an install that never opened settings moves too', () => {
  const { u } = move({ settings: null })
  assert.equal(settings.isConfigured(u), false)
  assert.equal(settings.backups(u).enabled, true)
})

test('a field nobody mapped stops the move and is named', () => {
  refused({ notes: [{ id: 'a', url: 'https://x/1', mood: 'good' }] }, /mood/)
  rmSync(path.join(dir, 'kothai.db'))
  refused({ notes: [{ id: 'a', url: 'https://x/1', ai: { summarised: true } }] }, /ai\.summarised/)
  rmSync(path.join(dir, 'kothai.db'))
  refused({ collections: [{ id: 'a', colour: 'red' }] }, /colour/)
  rmSync(path.join(dir, 'kothai.db'))
  refused({ chats: [{ id: 'a', title: 't', createdAt: 'x', updatedAt: 'x', messages: [], pinned: true }] }, /pinned/)
})

test('a missing picture is reported, not fatal', () => {
  const { u, report } = move({ notes: [{ id: 'a', url: 'https://x/1', thumb: '/uploads/gone.jpg' }] })
  assert.deepEqual(report.missingFiles, ['gone.jpg'])
  assert.equal(moved(u, 'a').thumb?.name, 'gone.jpg')
})

test('the old file has the same bytes afterwards, and running again changes nothing', () => {
  const { file, uploads } = writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1' }] })
  const before = readFileSync(file)
  moveLibrary(file, target(), uploads)
  assert.deepEqual(readFileSync(file), before)
  const after = readFileSync(target())
  assert.throws(() => moveLibrary(file, target(), uploads), MoveError)
  assert.deepEqual(readFileSync(target()), after)
  assert.ok(!existsSync(`${target()}.partial`))
})

test('what a crashed move left behind does not get in the way', () => {
  const { file, uploads } = writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1' }] })
  const half = new DatabaseSync(`${target()}.partial`)
  half.exec('CREATE TABLE junk (a)')
  half.close()
  assert.equal(moveLibrary(file, target(), uploads).items, 1)
})

test('changes still in the old database’s log are moved, and the live library is untouched meanwhile', () => {
  const { file, uploads } = writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1' }] })
  const live = new DatabaseSync(file)
  live.exec('PRAGMA journal_mode = WAL')
  live.prepare('INSERT INTO notes (id, data) VALUES (?, ?)').run(
    'b',
    JSON.stringify({
      id: 'b',
      createdAt: '2026-01-01T00:00:00.000Z',
      type: 'link',
      url: 'https://x/2',
      content: 'https://x/2',
      title: 'b',
      tags: [],
    }),
  )
  _useMemoryDb()
  assert.equal(moveLibrary(file, target(), uploads).items, 2)
  assert.equal(items.countItems(ownerId()), 0, 'the open library was not the one written to')
  live.close()
})

test('something that is not a Kothai 1.4 library is refused in plain words', () => {
  const file = path.join(dir, 'kothai.db')
  const d = new DatabaseSync(file)
  d.exec('CREATE TABLE other (a)')
  d.close()
  assert.throws(() => moveLibrary(file, target(), dir), /1\.4/)
})

test('running out of room leaves no new library, and says so', () => {
  const { file, uploads } = writeOldLibrary(dir, {
    notes: Array.from({ length: 200 }, (_, i) => ({
      id: `n${i}`,
      url: `https://x/${i}`,
      article: 'word '.repeat(400),
    })),
  })
  const script = `import { moveLibrary } from ${JSON.stringify(path.resolve('apps/server/core/db/move.ts'))}
    try { moveLibrary(...${JSON.stringify([file, target(), uploads])}); console.log('moved') }
    catch (e) { console.log(e.constructor.name, e.message) }`
  // A cap on how large a file this process may write stands in for a full disk.
  const out = spawnSync(
    'sh',
    ['-c', 'ulimit -f 200; exec "$0" --input-type=module -e "$1"', process.execPath, script],
    {
      encoding: 'utf8',
    },
  )
  assert.match(out.stdout, /^MoveError There is not enough free disk space/, out.stderr)
  assert.deepEqual(readdirSync(dir).sort(), ['kothai.db', 'uploads'])
})

test('an image pasted into 1.4.0, with the text typed beside it and what the model saw', () => {
  const pasted = {
    id: 'pic',
    type: 'image',
    image: '/uploads/pasted.png',
    content: 'my new lamp\n\nA brass lamp on a desk',
    description: 'A brass lamp on a desk',
    ai: { classify: true, vision: true },
  }
  const at = '2026-02-02T00:00:00.000Z'
  const { u } = move({
    notes: [pasted, { ...pasted, id: 'bare', content: 'A brass lamp on a desk', ai: { vision: false } }],
    chats: [
      {
        id: 'c',
        title: 'c',
        createdAt: at,
        updatedAt: at,
        messages: [{ role: 'ai', text: 'a', sources: [{ ...pasted, createdAt: at, title: 't' }] }],
      },
    ],
    files: ['pasted.png'],
  })
  const item = moved(u, 'pic')
  assert.deepEqual(item.content, { source: 'typed', text: 'my new lamp' }, 'the model’s words are not the person’s')
  assert.equal(item.imageText, 'A brass lamp on a desk')
  assert.equal(item.extractedAt, null)
  assert.equal(moved(u, 'bare').content, null)
  assert.equal(chats.get(u, 'c')?.messages[0].sources[0].typed, 'my new lamp')
})

test('text 1.4 cut through the middle of an emoji does not stop the move', () => {
  const half = 'hello \ud83d'
  const at = '2026-02-02T00:00:00.000Z'
  const { u } = move({
    notes: [{ id: 'a', url: 'https://x/1', siteTitle: half, siteDesc: half, tags: [half] }],
    collections: [{ id: 's', name: half }],
    chats: [{ id: 'c', title: half, createdAt: at, updatedAt: at, messages: [{ role: 'user', text: half }] }],
  })
  assert.equal(moved(u, 'a').siteTitle, 'hello \ufffd')
  assert.equal(chats.list(u).chats[0].title, 'hello \ufffd')
})

test('a log left behind by a deleted library.db does not replace the moved one', () => {
  const { file, uploads } = writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1' }] })
  openLibrary(target())
  ownerId()
  const log = readFileSync(`${target()}-wal`)
  assert.ok(log.length)
  db().close()
  rmSync(target())
  writeFileSync(`${target()}-wal`, log)
  moveLibrary(file, target(), uploads)
  openLibrary(target())
  assert.equal(items.countItems(ownerId()), 1)
})

test('the new file is whole by itself before it takes its name', () => {
  const { file, uploads } = writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1' }] })
  moveLibrary(file, target(), uploads)
  assert.deepEqual(readdirSync(dir).sort(), ['kothai.db', 'library.db', 'uploads'])
  // Read where no log could be found beside it.
  const alone = path.join(dir, 'alone.db')
  copyFileSync(target(), alone)
  const d = new DatabaseSync(alone, { readOnly: true })
  assert.equal(d.prepare('SELECT count(*) AS n FROM items').get()?.n, 1)
  assert.equal(d.prepare('PRAGMA journal_mode').get()?.journal_mode, 'delete', 'never written through a log')
  d.close()
})

test('a picture missing from an old chat is reported too', () => {
  const at = '2026-02-02T00:00:00.000Z'
  const { report } = move({
    chats: [
      {
        id: 'c',
        title: 'c',
        createdAt: at,
        updatedAt: at,
        messages: [{ role: 'user', text: 'q', image: '/uploads/lost.png' }],
      },
    ],
  })
  assert.deepEqual([report.missingFiles, report.missingChatFiles], [[], ['lost.png']])
})

test('a library of thousands moves in seconds, not minutes', () => {
  const timeMove = (n: number) => {
    const at = mkdtempSync(path.join(dir, `${n}-`))
    const notes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, url: `https://x/${i}` }))
    const { file, uploads } = writeOldLibrary(at, { notes })
    const started = process.cpuUsage()
    moveLibrary(file, path.join(at, 'library.db'), uploads)
    const { user, system } = process.cpuUsage(started)
    return (user + system) / 1000
  }
  // Four thousand took 7 s when every read looked through every job. A fixed
  // limit failed on CI, whose runners took 10 s for what a laptop does in
  // 2.6 s (2026-12-22), so four times the notes is measured against one times.
  // In CPU time: by the clock, other work on the machine made it anything from
  // 2x to 16x (2026-12-31). It is under 4x, and 6.5x without `jobs_by_item`,
  // which the limit of 8x there was before let through.
  const one = timeMove(1000)
  const four = timeMove(4000)
  assert.ok(four < one * 5, `${Math.round(one)} ms for 1000, ${Math.round(four)} ms for 4000`)
})
