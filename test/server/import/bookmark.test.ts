import test from 'node:test'
import assert from 'node:assert/strict'
import { usableUrl, importTags, importDate, clipText } from '../../../apps/server/import/untrusted.ts'
import { deriveBookmarkItem, type BookmarkItem } from '../../../apps/server/import/bookmark.ts'

test('usableUrl: http(s) only, capped, trimmed', () => {
  assert.equal(usableUrl('javascript:alert(1)'), null)
  assert.equal(usableUrl('ftp://x'), null)
  assert.equal(usableUrl(`https://a.com/${'x'.repeat(2040)}`), null)
  assert.equal(usableUrl(' https://a.com/x '), 'https://a.com/x')
  assert.equal(usableUrl(42), null)
  // Nothing after the scheme: canonicalUrl returns null, and the route counted
  // it as "already saved".
  assert.equal(usableUrl('https://'), null)
  assert.equal(usableUrl('http:// '), null)
})

test('clipText: keeps newlines, collapses spaces, strips control characters, slices', () => {
  assert.equal(clipText('  a \t  b\u0000\nc\u0007  ', 100), 'a b\nc')
  assert.equal(clipText('abcdef', 3), 'abc')
  assert.equal(clipText(null, 3), '')
})

test('importTags: splits, trims, lower-cases, dedupes and caps', () => {
  assert.deepEqual(importTags('Design| Fonts|design|', '|'), ['design', 'fonts'])
  assert.equal(
    importTags(
      Array.from({ length: 25 }, (_, i) => `t${i}`),
      ',',
    ).length,
    20,
  )
  assert.deepEqual(importTags(['  A   B ', 7, ''], ','), ['a b'])
  assert.equal(importTags('x'.repeat(100), ',')[0]!.length, 60)
})

test('importDate: seconds, milliseconds, numeric string and ISO; zero for junk', () => {
  assert.equal(importDate(1684913522), 1684913522)
  assert.equal(importDate(1684913522000), 1684913522)
  assert.equal(importDate('1684913522'), 1684913522)
  assert.equal(importDate('2026-09-20T10:15:00.000Z'), Date.UTC(2026, 8, 20, 10, 15) / 1000)
  assert.equal(importDate('nonsense'), 0)
  assert.equal(importDate('2200-01-01T00:00:00Z'), 0)
})

const item = (over: Partial<BookmarkItem> = {}): BookmarkItem => ({
  url: 'https://example.com/a',
  title: 'A title',
  tags: [],
  note: '',
  savedAt: 1684913522,
  ...over,
})

test('deriveBookmarkItem: a tagged item keeps its tags and marks them user-edited', () => {
  const n = deriveBookmarkItem(item({ tags: ['x', 'y'] }))
  assert.deepEqual(n.tags, ['x', 'y'])
  assert.equal(n.tagsEdited, true)
})

test('deriveBookmarkItem: an untagged item is not marked as tagged by hand', () => {
  const n = deriveBookmarkItem(item())
  assert.deepEqual(n.tags, [])
  assert.equal(n.tagsEdited, false)
})

test('deriveBookmarkItem: an empty title falls back to deriveTitle(url)', () => {
  assert.equal(deriveBookmarkItem(item({ title: '' })).title, 'https://example.com/a')
})

test('deriveBookmarkItem: a YouTube URL is a video', () => {
  assert.equal(deriveBookmarkItem(item({ url: 'https://youtu.be/abc' })).type, 'video')
  assert.equal(deriveBookmarkItem(item()).type, 'link')
})

test('deriveBookmarkItem: savedAt 0 means now; otherwise the saved date', () => {
  const now = Date.parse(deriveBookmarkItem(item({ savedAt: 0 })).createdAt!)
  assert.ok(Math.abs(now - Date.now()) < 5000)
  assert.equal(deriveBookmarkItem(item()).createdAt, new Date(1684913522 * 1000).toISOString())
})

test('deriveBookmarkItem: a note is kept, capped; none is empty', () => {
  assert.equal(deriveBookmarkItem(item({ note: 'hello' })).note, 'hello')
  assert.equal(deriveBookmarkItem(item({ note: 'x'.repeat(5000) })).note!.length, 4000)
  assert.equal(deriveBookmarkItem(item()).note, '')
})
