import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOURCES, isAwaitingContent, sourceLabel } from '../../apps/web/domain/source.ts'
import { sourceKey } from '../../apps/server/data/query.ts'
import type { ItemType } from '@kothai/api'
import type { UIItem } from '../../apps/web/types.ts'

test('server sourceKey agrees with client SOURCES on every predicate', () => {
  // Annotated, not inferred: `type` would otherwise widen to `string` and stop
  // being the ItemType both sides of this parity check are typed against.
  const fixtures: { url: string | null; type: ItemType }[] = [
    { url: 'https://www.instagram.com/reel/A/', type: 'video' },
    { url: 'https://www.instagram.com/p/B/', type: 'video' },
    { url: 'https://github.com/o/r', type: 'link' },
    { url: 'https://x.com/u/status/1', type: 'link' },
    { url: 'https://www.tiktok.com/@u/video/1', type: 'video' },
    { url: 'https://reddit.com/r/x', type: 'link' },
    { url: 'https://example.com/a', type: 'link' },
  ]
  for (const f of fixtures) {
    const item: UIItem = {
      id: 'x',
      ts: 0,
      type: f.type,
      tags: [],
      pending: false,
      url: f.url,
      host: f.url ? new URL(f.url).hostname.replace(/^www\./, '') : undefined,
    }
    const clientKey = SOURCES.find(s => s.test(item))?.key ?? null
    assert.equal(sourceKey(f), clientKey, String(f.url))
  }
})

// --- isAwaitingContent -------------------------------------------------------
// Pins the gate that decides whether a tile renders as loading. Its first
// version tested `pending` alone, which lit a whole screen of a real library
// with permanently shimmering tiles: `pending` only means the model pass hasn't
// run, and a link with no picture stays pending and thumbnail-less forever.

test('a freshly imported note, before its metadata is fetched, is awaiting content', () => {
  assert.equal(isAwaitingContent({ pending: true, fetched: false, thumb: null }), true)
})

test('metadata already attempted means this IS the final content, however bare', () => {
  // The case that broke it: pending (the model pass is still queued) but the
  // fetch already ran and found no picture. Nothing more is coming.
  assert.equal(isAwaitingContent({ pending: true, fetched: true, thumb: null }), false)
})

test('a note that already has a picture is never a skeleton, even while pending', () => {
  assert.equal(isAwaitingContent({ pending: true, fetched: false, thumb: '/api/v1/files/a' }), false)
})

test('a settled note is never a skeleton', () => {
  assert.equal(isAwaitingContent({ pending: false, fetched: false, thumb: null }), false)
})

// A note, an image or a PDF came from nowhere: the item view named its source
// "Web" beside an external-link icon, for something that was never on the web.
test('something saved as itself is named by its kind, not as the web', () => {
  const own = (type: ItemType): UIItem => ({ id: 'x', ts: 0, type, tags: [], pending: false, url: null, host: '' })
  assert.deepEqual(
    (['note', 'image', 'pdf'] as const).map(t => sourceLabel(own(t))),
    ['Note', 'Image', 'PDF'],
  )
  assert.equal(sourceLabel({ ...own('link'), url: 'https://example.com', host: 'example.com' }), 'example.com')
})
