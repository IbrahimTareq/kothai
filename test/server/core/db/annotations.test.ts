// Highlights: what is kept of a marked passage, and where it is found again
// once the text around it changes.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addHighlight, anchor, removeHighlight } from '../../../../apps/server/core/db/annotations.ts'
import { copyLibraryTo, replaceLibrary } from '../../../../apps/server/core/db/backup.ts'
import * as items from '../../../../apps/server/core/db/items.ts'
import { clearLibrary } from '../../../../apps/server/core/db/library.ts'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

function saved(body: string, source: items.ContentSource = 'article'): string {
  const { id } = items.addItem(u, { type: 'link', url: 'https://example.com/a', title: 'A' })
  items.setContent(u, id, source, body)
  return id
}
const get = (id: string) => {
  const item = items.getItem(u, id)
  assert.ok(item, `no item ${id}`)
  return item
}
// Marks the first place the words appear.
function mark(id: string, words: string) {
  const start = get(id).content?.text.indexOf(words) ?? -1
  assert.ok(start >= 0, `no "${words}" in the text`)
  const h = addHighlight(u, id, start, start + words.length)
  assert.ok(typeof h === 'object', String(h))
  return h
}
const rows = () => db().prepare('SELECT * FROM annotations').all()

test('a highlight takes its quote, context and page from the stored text', () => {
  const before = `${'a'.repeat(50)}\fpage two\f${'b'.repeat(40)} `
  const after = ` ${'c'.repeat(50)}`
  const id = saved(`${before}the words${after}`, 'file')

  const h = addHighlight(u, id, before.length, before.length + 9)

  assert.ok(typeof h === 'object')
  assert.deepEqual(h, { id: h.id, quote: 'the words', start: before.length, end: before.length + 9, page: 3 })
  assert.deepEqual(get(id).highlights, [h])
  const [row] = rows()
  assert.equal(row?.prefix, before.slice(-32))
  assert.equal(row?.suffix, after.slice(0, 32))
})

test('an article highlight has no page, and highlights list in text order with the lost ones last', () => {
  const id = saved('one two three')
  const three = mark(id, 'three')
  const one = mark(id, 'one')
  const two = mark(id, 'two')
  assert.equal(one.page, null)
  assert.deepEqual(get(id).highlights, [one, two, three])

  items.setContent(u, id, 'article', 'two three')

  assert.deepEqual(
    get(id).highlights.map(h => [h.quote, h.start]),
    [
      ['two', 0],
      ['three', 4],
      ['one', null],
    ],
  )
  assert.ok(!('highlights' in (items.listItems(u)[0] ?? {})), 'cards carry none')
})

test('a range outside the text, empty or over 2,000 characters is refused', () => {
  const id = saved('x'.repeat(3_000))
  const bad: [number, number][] = [
    [-1, 5],
    [5, 5],
    [6, 5],
    [2_995, 3_001],
    [0, 2_001],
    [0.5, 4],
  ]
  for (const [start, end] of bad) assert.equal(addHighlight(u, id, start, end), 'bad_range', `${start}-${end}`)
  assert.equal(rows().length, 0)
  assert.equal(typeof addHighlight(u, id, 0, 2_000), 'object')
})

test('the 501st highlight is refused', () => {
  const id = saved('x '.repeat(600))
  for (let i = 0; i < 500; i++) assert.equal(typeof addHighlight(u, id, i * 2, i * 2 + 1), 'object')
  assert.equal(addHighlight(u, id, 1_000, 1_001), 'too_many')
  assert.equal(rows().length, 500)
})

test('only article and file content take highlights', () => {
  for (const source of ['page', 'captions', 'typed'] as const) {
    _useMemoryDb()
    u = ownerId()
    assert.equal(addHighlight(u, saved('some words', source), 0, 4), 'not_readable', source)
  }
  const { id } = items.addItem(u, { type: 'link', url: 'https://example.com/b', title: 'B' })
  assert.equal(addHighlight(u, id, 0, 4), 'not_readable')
  assert.equal(addHighlight(u, 'no-such-item', 0, 4), 'not_readable')
})

test('a highlight over others becomes one that spans them all', () => {
  const id = saved('one two three four five')
  mark(id, 'one two')
  mark(id, 'four')
  const five = mark(id, 'five')

  const h = addHighlight(u, id, 4, 16) // "two three fo"

  assert.ok(typeof h === 'object')
  assert.equal(h.quote, 'one two three four')
  assert.deepEqual(get(id).highlights, [h, five])
})

test('re-anchors to the occurrence whose context matches', () => {
  const id = saved('The second time, the cat sat on the mat.')
  mark(id, 'the cat')
  const next = 'At first the cat slept. The second time, the cat sat on the mat.'

  items.setContent(u, id, 'article', next)

  const [h] = get(id).highlights
  assert.equal(h?.start, next.lastIndexOf('the cat'))
  assert.equal(h?.end, next.lastIndexOf('the cat') + 7)
})

test('the context decides, the first of equals wins, and a quote still in place stays', () => {
  const h = { quote: 'it', prefix: 'see ', suffix: ' now', start: null }
  assert.equal(anchor('it, then see it now', h), 13)
  assert.equal(anchor('it it', h), 0)
  assert.equal(anchor('gone', h), null)
  assert.equal(anchor('it, then see it now', { ...h, start: 0 }), 0)
  // startsWith reads a null position as 0, which would pin a lost highlight to
  // the start of the text whatever its context says.
  assert.equal(anchor('it, see it now', h), 8)
})

test('a re-fetch that lands two highlights on overlapping words leaves one', () => {
  const id = saved('Early: the cat sat. Later: the cat ran.')
  mark(id, 'the cat')
  const again = get(id).content?.text.lastIndexOf('the cat') ?? -1
  addHighlight(u, id, again, again + 7)
  mark(id, 'ran')

  // Only one "the cat" is left, so both find it.
  items.setContent(u, id, 'article', 'Now the cat sat, and ran.')

  assert.deepEqual(
    get(id).highlights.map(h => [h.quote, h.start, h.end]),
    [
      ['the cat', 4, 11],
      ['ran', 21, 24],
    ],
  )
  assert.equal(rows().length, 2)
})

test('a re-read PDF moves the page with the quote', () => {
  const id = saved('one\ftwo words', 'file')
  assert.equal(mark(id, 'words').page, 2)
  items.setContent(u, id, 'file', 'one\fnew page\ftwo words')
  assert.equal(get(id).highlights[0]?.page, 3)
})

test('a quote no longer in the text keeps its row with no position', () => {
  const id = saved('one\ftwo words', 'file')
  const h = mark(id, 'words')
  items.setContent(u, id, 'file', 'nothing alike')
  assert.deepEqual(get(id).highlights, [{ id: h.id, quote: 'words', start: null, end: null, page: null }])
  items.setContent(u, id, 'file', 'words again')
  assert.equal(get(id).highlights[0]?.start, 0)
})

test('deleting the item deletes its highlights', () => {
  const id = saved('some words')
  mark(id, 'words')
  items.deleteItem(u, id)
  assert.equal(rows().length, 0)
})

test('adding or removing a highlight bumps the item’s rev', () => {
  const id = saved('some words')
  const before = get(id).rev
  const h = mark(id, 'words')
  const added = get(id).rev
  assert.ok(added > before)

  assert.equal(removeHighlight(u, id, 'no-such'), false)
  assert.equal(removeHighlight('other', id, h.id), false)
  assert.equal(get(id).rev, added)

  assert.equal(removeHighlight(u, id, h.id), true)
  assert.ok(get(id).rev > added)
  assert.deepEqual(get(id).highlights, [])
})

test('a restore brings back highlights and key points', () => {
  const id = saved('some words')
  const h = mark(id, 'words')
  items.patchItem(u, id, { points: 'first\nsecond', pointedAt: '2026-01-02T00:00:00.000Z' })
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-highlights-'))
  try {
    const file = path.join(dir, 'copy.db')
    copyLibraryTo(file)
    clearLibrary(u)
    replaceLibrary(u, file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const back = get(id)
  assert.deepEqual(back.highlights, [h])
  assert.equal(back.points, 'first\nsecond')
  assert.equal(back.pointedAt, '2026-01-02T00:00:00.000Z')
})
