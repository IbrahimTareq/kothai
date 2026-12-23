// Tests for apps/server/routes/import.ts — the HTTP route tying the ZIP reader
// and the importer registry to the library. Runs the handler directly against
// a fake req/res, over the real stores on an in-memory database: the stand-ins
// used here before had to copy their rules by hand, and a looser copy once hid
// a smart Space's removed items being brought back by an import.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { mockReq, mockRes, text, texts } from '../../helpers/http.ts'
import { fresh, indexed, jobs, save, u } from '../../helpers/library.ts'
import { countItems, getItem, selectCards } from '../../../apps/server/core/db/items.ts'
import type { NewItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { listTrash, trashItem } from '../../../apps/server/core/db/trash.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

// The library as it stands, newest added first.
const notes = () => selectCards(u, 'ORDER BY i.seq DESC')
const all = () => spaces.all(u)
const spaceById = (id: string) => all().find(s => s.id === id)

// Spaces with ids a test can name, and the items they mention.
function seedSpaces(list: { id: string; name: string; tags: string[]; itemIds: string[]; removedIds?: string[] }[]) {
  for (const s of list.toReversed()) {
    const made = spaces.create(u, { name: s.name, tags: s.tags })
    db().prepare('UPDATE spaces SET id = ? WHERE id = ?').run(s.id, made.id)
    for (const id of [...s.itemIds, ...(s.removedIds ?? [])]) if (!getItem(u, id)) save({ id })
    spaces.addItems(u, s.id, s.itemIds)
    for (const id of s.removedIds ?? []) spaces.removeItem(u, s.id, id)
  }
}

// ---- fake importer override (for testing route defensiveness against a
// misbehaving/future importer, without needing a real broken export) -------
// Deliberately NOT typed as `Importer`: the one override below returns
// `warnings: undefined`, which is exactly the shape this test exists to send
// and which `ParsedExport` cannot express. mock.module's namedExports is typed
// `object`, so the seam accepts it — and typing it as an Importer here would
// have meant weakening ParsedExport in the source to suit a test.
interface MisbehavingImporter {
  name: string
  parse: () => { items: unknown[]; collections: unknown[]; warnings: undefined }
  deriveItem: (item: { url: string }) => NewItem
}
let importerOverride: MisbehavingImporter | null = null

function reset() {
  fresh()
  importerOverride = null
}

const realImportIndex = await import('../../../apps/server/import/index.ts')

mock.module('../../../apps/server/import/index.ts', {
  namedExports: {
    ...realImportIndex,
    findImporter: (files: Map<string, Buffer>) => importerOverride ?? realImportIndex.findImporter(files),
  },
})

const { handleImport } = await import('../../../apps/server/routes/import.ts')

// ---- fake req helper ------------------------------------------------------
// mockReq builds a real IncomingMessage over a real socket, which satisfies
// readBody's req.on('data'/'end'/'error') + req.destroy() contract — so the
// route still exercises the REAL http.ts readBody (and its size-limit
// rejection path) rather than a stand-in. It replaced a bare EventEmitter,
// which no handler's `req: IncomingMessage` parameter would accept without a
// cast. Responses come from mockRes() at each call site, for the reasons in
// test/helpers/http.ts's header.
function fakeReq(payload: unknown) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return mockReq({ method: 'POST', url: '/api/v1/imports', body: raw })
}

function b64(obj: unknown) {
  return Buffer.from(JSON.stringify(obj)).toString('base64')
}

function savedPostsPayload(rows: unknown[]) {
  return { saved_saved_media: rows }
}

// The route's file-not-zip fallback carries exactly ONE named file, but
// parse() matches saved_posts.json / saved_collections.json by FILE NAME —
// not by JSON top-level key — so a saved_posts + saved_collections scenario
// can only be exercised through a real two-entry ZIP (see makeZip below).
function savedPostsAndCollectionsZip(rows: unknown[], collectionRows: unknown[]) {
  return makeZip([
    {
      name: 'your_instagram_activity/saved/saved_posts.json',
      data: Buffer.from(JSON.stringify(savedPostsPayload(rows))),
    },
    {
      name: 'your_instagram_activity/saved/saved_collections.json',
      data: Buffer.from(JSON.stringify({ saved_saved_collections: collectionRows })),
    },
  ])
}

function post(poster: string, code: string, ts = 1718000000, { path = 'p' }: { path?: string } = {}) {
  return {
    title: poster,
    string_map_data: { 'Saved on': { href: `https://www.instagram.com/${path}/${code}/`, timestamp: ts } },
  }
}

// parseSavedPosts falls back to ANY usable http(s) href when a row has no
// Instagram-permalink-shaped one (instagram.ts:116) — so a non-Instagram
// link is a real, reachable shape for an "item", not just a theoretical one.
function nonIgPost(title: string, href: string, ts = 1718000000) {
  return { title, string_map_data: { 'Saved on': { href, timestamp: ts } } }
}

// Minimal valid stored-mode ZIP builder (mirrors test/zip.test.ts's approach)
// so the corrupt-ZIP test can also sanity-check a WELL-formed one without a
// third-party zip library — deliberately reuses the "PK" sniff the route uses.
// The memo lives beside the function rather than on it: a property hung off a
// function object has no place in its type, and the only alternatives were a
// cast or a namespace (which erasableSyntaxOnly forbids — see tsconfig).
let crcTable: number[] | null = null
function crc32(buf: Buffer) {
  if (!crcTable) {
    const t: number[] = []
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c >>> 0
    }
    crcTable = t
  }
  const table = crcTable
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function makeZip(entries: { name: string; data: Buffer }[]) {
  // entries: [{ name, data: Buffer }]
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const compressed = deflateRawSync(data)
    const crc = crc32(data)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0, 6) // flags
    localHeader.writeUInt16LE(8, 8) // method: deflate
    localHeader.writeUInt16LE(0, 10) // time
    localHeader.writeUInt16LE(0, 12) // date
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuf, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)

    offset += localHeader.length + nameBuf.length + compressed.length
  }
  const centralStart = offset
  const central = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(central.length, 12)
  eocd.writeUInt32LE(centralStart, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, central, eocd])
}

// ---- tests ----------------------------------------------------------------

test('happy path: imports posts, queues their work, reports counts', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111'), post('chefsteps', 'BBB222')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)

  assert.equal(sent.code, 200)
  assert.equal(sent.json().importer, 'instagram')
  assert.equal(sent.json().imported, 2)
  assert.equal(sent.json().skipped, 0)
  assert.equal(sent.json().failed, 0)
  assert.deepEqual(sent.json().warnings, [])
  assert.equal(notes().length, 2)
  assert.deepEqual(
    jobs().map(j => [j.kind, j.reason, j.priority]),
    [
      ['fetch', 'import', 10],
      ['fetch', 'import', 10],
    ],
    'each is queued to be fetched, behind anything a person does',
  )
})

test('an imported item carries the instagram tag and a createdAt derived from savedAt', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111', 1718000000)])
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), mockRes().res)

  assert.equal(notes().length, 1)
  const [added] = notes()
  assert.deepEqual(added.tags, ['instagram'])
  assert.equal(added.createdAt, new Date(1718000000 * 1000).toISOString())
  assert.equal(added.url, 'https://www.instagram.com/p/AAA111/')
  assert.deepEqual(indexed('text:natgeo'), [added.id], 'found by its words before any work has run')
})

test('url dedup: re-importing the same export is idempotent', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111')])
  const { res: res1, sent: sent1 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res1)
  assert.equal(sent1.json().imported, 1)

  const { res: res2, sent: sent2 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res2)
  assert.equal(sent2.json().imported, 0, 'nothing new to add the second time')
  assert.equal(sent2.json().skipped, 1)
  assert.equal(notes().length, 1, 'no duplicate note was created')
})

test('a duplicate url WITHIN one export is also deduped (not just against pre-existing notes)', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111'), post('natgeo', 'AAA111')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 1)
  assert.equal(sent.json().skipped, 1)
})

// MUST FIX 1 (review round): dedup must key on a CANONICAL url, not the raw
// string — a hand-saved link and the same post re-arriving via export almost
// never share byte-identical URLs.
test('canonical url dedup: www / trailing slash / tracking query do not defeat dedup against an existing note', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://instagram.com/p/AAA111' })
  const payload = savedPostsPayload([post('natgeo', 'AAA111')]) // https://www.instagram.com/p/AAA111/
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 0)
  assert.equal(sent.json().skipped, 1)
  assert.equal(notes().length, 1, 'still just the one pre-existing note')
})

test('canonical url dedup: a tracking query string on the pre-existing note does not defeat dedup', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://www.instagram.com/p/AAA111/?igsh=abc123' })
  const payload = savedPostsPayload([post('natgeo', 'AAA111')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 0)
  assert.equal(sent.json().skipped, 1)
})

test('canonical url dedup: /reel/<code>/ and /p/<code>/ for the same shortcode are the same post', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://www.instagram.com/reel/AAA111/' })
  const payload = savedPostsPayload([post('natgeo', 'AAA111', 1718000000, { path: 'p' })])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 0)
  assert.equal(sent.json().skipped, 1, '/p/AAA111/ must be recognized as the same post as the existing /reel/AAA111/')
})

// MUST FIX F6 (review round): the /p|reel|reels|tv/ path KEYWORD match must
// be case-insensitive (Instagram never actually produces uppercase here, but
// nothing guarantees a hand-typed/hand-edited url won't be) — the captured
// SHORTCODE itself, however, must stay case-sensitive, since shortcodes are.
test('canonical url dedup is case-insensitive on the IG path keyword only', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://www.instagram.com/P/AAA111/' })
  const payload = savedPostsPayload([post('natgeo', 'AAA111')]) // lowercase /p/
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().skipped, 1, 'uppercase /P/ and lowercase /p/ must be recognized as the same post')
})

// MUST FIX F1 (review round, HIGH — silent data loss): an earlier version of
// canonicalUrl dropped the query string and port for EVERY host (not just
// Instagram), so distinct non-Instagram links with different query params
// or ports false-merged into the SAME canonical key — losing one of the two
// notes entirely. This is reachable today: parseSavedPosts falls back to
// any usable href when a row has no Instagram-permalink-shaped one.
test('two distinct query-differentiated non-Instagram URLs import as two separate notes, not merged', async () => {
  reset()
  const payload = savedPostsPayload([
    nonIgPost('yt1', 'https://www.youtube.com/watch?v=AAA'),
    nonIgPost('yt2', 'https://www.youtube.com/watch?v=BBB'),
  ])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 2, 'both distinct links must be imported, not merged into one')
  assert.equal(sent.json().skipped, 0)
  assert.equal(notes().length, 2)
})

test('two distinct non-Instagram URLs differing only by port are treated as distinct notes', async () => {
  reset()
  const payload = savedPostsPayload([
    nonIgPost('a', 'https://example.com:8443/a'),
    nonIgPost('b', 'https://example.com:9999/a'),
  ])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 2)
})

test('a hand-saved non-Instagram link and a distinct-query import target both survive (no cross-item false merge)', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://news.ycombinator.com/item?id=1' })
  const payload = savedPostsPayload([nonIgPost('hn2', 'https://news.ycombinator.com/item?id=2')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 1, 'a distinct thread (different id=) must still be imported')
  assert.equal(notes().length, 2, 'the pre-existing note must not have been treated as a match and dropped')
})

test('a tracking query param (utm_) alone does not defeat dedup for a non-Instagram link', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://example.com/article' })
  const payload = savedPostsPayload([nonIgPost('x', 'https://example.com/article?utm_source=ig&utm_medium=share')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().skipped, 1)
  assert.equal(sent.json().imported, 0)
})

// ALSO fix #1 (review round): `si` is a YouTube/Spotify share-tracking
// param, but on an arbitrary host it could just as easily be a real query
// param (e.g. a search-index id) — stripping it globally would false-merge
// distinct links on unrelated sites the same way F1 did for `v=`/`id=`.
test('the "si" tracking param is stripped on YouTube (dedup survives it)', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://www.youtube.com/watch?v=AAA' })
  const payload = savedPostsPayload([nonIgPost('x', 'https://www.youtube.com/watch?v=AAA&si=abc123')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().skipped, 1, 'si must be stripped on youtube.com so dedup still matches')
})

test('the "si" query param is NOT stripped on an arbitrary host — two distinct si values stay distinct', async () => {
  reset()
  const payload = savedPostsPayload([
    nonIgPost('a', 'https://shop.example.com/list?si=1'),
    nonIgPost('b', 'https://shop.example.com/list?si=2'),
  ])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.json().imported, 2, 'si is a real (non-tracking) param on this host and must not be stripped')
})

test('a post in multiple IG collections lands in each corresponding Space', async () => {
  reset()
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [
      { title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] },
      { title: 'Travel', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] },
    ],
  )
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)

  assert.equal(sent.json().imported, 1)
  assert.equal(sent.json().spaces, 2)
  const names = all()
    .map(s => s.name)
    .sort()
  assert.deepEqual(names, ['Recipes', 'Travel'])
  const itemId = notes()[0].id
  for (const s of all()) assert.ok(s.itemIds.includes(itemId), `note filed into ${s.name}`)
})

test('an existing Space is matched case-insensitively rather than duplicated', async () => {
  reset()
  seedSpaces([{ id: 'space-existing', name: 'recipes', tags: [], itemIds: [] }])
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)

  assert.equal(all().length, 1, 'no duplicate Space was created for a case-different name match')
  assert.equal(all()[0].id, 'space-existing')
  assert.ok(all()[0].itemIds.includes(notes()[0].id))
})

// MUST FIX 2 (review round): filing must resolve from `items`, not from only
// newly-added notes — otherwise a re-import (dedup skip) can never sync a
// collection the user added the post to after the last export.
test('re-import with a NEWLY-added IG collection files the already-existing note into a new Space', async () => {
  reset()
  // First import: no collections file at all, just the bare post.
  const first = savedPostsPayload([post('natgeo', 'AAA111')])
  const { res: res1, sent: sent1 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(first) }), res1)
  assert.equal(sent1.json().imported, 1)
  assert.equal(sent1.json().spaces, 0)
  const itemId = notes()[0].id

  // Second import: same post (now a dedup-skip) but the export now also
  // carries a "Recipes" collection membership for it.
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res: res2, sent: sent2 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res2)

  assert.equal(sent2.json().imported, 0, 'the post itself is still a dedup-skip')
  assert.equal(sent2.json().skipped, 1)
  assert.equal(sent2.json().spaces, 1, 'a Space was still created/filed for the already-existing note')
  const space = all().find(s => s.name === 'Recipes')
  assert.ok(space, 'the Recipes Space was created')
  assert.ok(space.itemIds.includes(itemId), 'the EXISTING note (not a new one) was filed into it')
})

// MUST FIX F2 (review round, promoted from an earlier looser "addItem is
// idempotent" test that turned out to be vacuous — dedup meant `members`
// was empty on the second call, so addItem was never actually exercised a
// second time). Filing now resolves from `items` (so a re-import CAN see
// unchanged membership), which means the route itself — not just attach()'s
// internal dedup — must skip the redundant call, or a no-op re-import of a
// large export would cost one collections-table row write per membership,
// every single time.
test('re-importing an unchanged export writes nothing to its Spaces', async () => {
  reset()
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res: res1, sent: sent1 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res1)
  const itemId = notes()[0].id
  const filed = spaces.spacesRev(u)
  assert.equal(sent1.json().spaces, 1)

  const { res: res2, sent: sent2 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res2)
  assert.equal(spaces.spacesRev(u), filed, 'nothing is written for a membership that already exists')
  assert.equal(sent2.json().spaces, 0, 'nothing actually changed, so this collection is not reported as touched')
  const space = all().find(s => s.name === 'Recipes')
  assert.ok(space, 'the Space the import filed into went missing')
  assert.deepEqual(space.itemIds, [itemId])
})

// MUST FIX F4 (review round, MEDIUM — undoes a deliberate user action on the
// mainline path): for a PLAIN (non-smart) Space, addItem's attach() clears
// removedIds unconditionally — so re-filing a post the user had hand
// -removed from a Space the import itself created would silently resurrect
// it on every subsequent re-import. Same harm as the smart-Space guard
// (MUST FIX 4 from the prior round), just for manual removal instead of a
// tag rule, and it hits the common case: a Space the import created, from
// which the user then removed one post.
test('a re-import does not resurrect an item the user hand-removed from a PLAIN Space', async () => {
  reset()
  save({ id: 'existing-1', url: 'https://www.instagram.com/p/AAA111/' })
  seedSpaces([{ id: 'plain-1', name: 'Recipes', tags: [], itemIds: [], removedIds: ['existing-1'] }])
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)

  const space = spaceById('plain-1')
  assert.ok(space, 'the seeded plain Space went missing')
  assert.deepEqual(space.itemIds, [], 'hand-removed item must not be re-added')
  assert.deepEqual(space.removedIds, ['existing-1'], 'removal must stick — not cleared by the import')
  assert.equal(sent.json().spaces, 0, 'nothing actually changed for this Space')
})

// MUST FIX 4 (review round): a name collision with a SMART (tag-rule) Space
// must never reuse it — that would file unrelated posts into a rule-driven
// Space and, via attach()'s removedIds-clearing, resurrect items the user
// deliberately hand-removed from it.
test('a name collision with a SMART Space creates a distinct "(Instagram)" Space instead of reusing it', async () => {
  reset()
  seedSpaces([
    {
      id: 'smart-1',
      name: 'Recipes',
      tags: ['cooking'],
      itemIds: ['note-hand-added'],
      removedIds: ['note-hand-removed'],
    },
  ])
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)

  assert.equal(sent.json().spaces, 1)
  const smart = spaceById('smart-1')
  assert.ok(smart, 'the seeded smart Space went missing')
  assert.deepEqual(smart.itemIds, ['note-hand-added'], "the smart Space's membership is untouched")
  assert.deepEqual(smart.removedIds, ['note-hand-removed'], 'a hand-removed item must NOT be resurrected')

  const mirror = all().find(s => s.name === 'Recipes (Instagram)')
  assert.ok(mirror, 'a distinct Space was created for the IG collection instead')
  assert.ok(mirror.itemIds.includes(notes()[0].id))
  assert.equal(all().length, 2, 'exactly one new Space, the smart one untouched')
})

// MUST FIX F5 (review round, LOW): the "(Instagram)" fallback name was
// looked up but never re-checked for tags.length, so a user's OWN smart
// Space literally named "Recipes (Instagram)" would receive IG items and
// have its removedIds cleared — the exact harm the fallback exists to avoid,
// just one hop later.
test('if the "(Instagram)" fallback name is ALSO a smart Space, a further fresh Space is created instead', async () => {
  reset()
  seedSpaces([
    { id: 'smart-1', name: 'Recipes', tags: ['cooking'], itemIds: [], removedIds: [] },
    { id: 'smart-2', name: 'Recipes (Instagram)', tags: ['food'], itemIds: ['note-x'], removedIds: ['note-y'] },
  ])
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)

  const smart1 = spaceById('smart-1')
  const smart2 = spaceById('smart-2')
  assert.ok(smart1, 'the first seeded smart Space went missing')
  assert.ok(smart2, 'the second seeded smart Space went missing')
  assert.deepEqual(smart1.itemIds, [], 'the first smart Space is untouched')
  assert.deepEqual(smart2.itemIds, ['note-x'], 'the "(Instagram)"-named smart Space must ALSO be untouched')
  assert.deepEqual(smart2.removedIds, ['note-y'])

  const itemId = notes()[0].id
  const freshMirror = all().find(s => s.itemIds.includes(itemId))
  assert.ok(freshMirror, 'a third Space was created to hold the imported note')
  assert.notEqual(freshMirror.id, 'smart-1')
  assert.notEqual(freshMirror.id, 'smart-2')
})

// MUST FIX N1 (review round, MEDIUM — the fix above mints a duplicate Space
// on EVERY re-import). collections.all() is newest-first (create() unshifts
// — see fakeCreateSpace's comment above), so a naive last-wins index build
// resolves a name collision to whichever entry is OLDEST, not newest. Once
// the F5 fallback creates a plain mirror, the NEXT run's naive index would
// hand back the original (older) smart Space again for that same name,
// reject it again, and mint ANOTHER mirror — forever. This test imports the
// SAME export four times in a row and checks the mirror count never grows
// past one — a single import (like the F5 test above) cannot expose this,
// since the collision only exists starting on the SECOND run.
test('four consecutive re-imports against a same-named smart Space produce exactly ONE mirror Space', async () => {
  reset()
  seedSpaces([
    { id: 'smart-recipes', name: 'Recipes', tags: ['cooking'], itemIds: [], removedIds: [] },
    { id: 'smart-recipes-ig', name: 'Recipes (Instagram)', tags: ['food'], itemIds: [], removedIds: [] },
  ])
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  for (let i = 0; i < 4; i++) {
    await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), mockRes().res)
  }

  assert.equal(all().length, 3, 'exactly one mirror Space total, not one freshly minted per re-import')
  const mirrors = all().filter(s => s.name === 'Recipes (Instagram)' && (!s.tags || s.tags.length === 0))
  assert.equal(mirrors.length, 1)
  assert.ok(mirrors[0].itemIds.includes(notes()[0].id))

  const smartRecipes = spaceById('smart-recipes')
  const smartRecipesIg = spaceById('smart-recipes-ig')
  assert.ok(smartRecipes, 'the seeded smart "Recipes" Space went missing')
  assert.ok(smartRecipesIg, 'the seeded smart "Recipes (Instagram)" Space went missing')
  assert.deepEqual(smartRecipes.itemIds, [], 'the smart "Recipes" Space is never touched')
  assert.deepEqual(smartRecipesIg.itemIds, [], 'the smart "Recipes (Instagram)" Space is never touched')
})

test('unrecognized payload -> 400', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'random.json', data: b64({ hello: 'world' }) }), res)
  assert.equal(sent.code, 400)
  assert.match(text(sent.json().error), /not a recognized export/i)
})

test('corrupt ZIP -> 400, not a 500', async () => {
  reset()
  const fakeZip = Buffer.concat([Buffer.from('PK'), Buffer.from([3, 4]), Buffer.from('garbage, not a real zip')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: fakeZip.toString('base64') }), res)
  assert.equal(sent.code, 400)
  assert.match(text(sent.json().error), /could not read that zip/i)
})

test('a well-formed ZIP containing saved_posts.json imports correctly', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111')])
  const zip = makeZip([
    { name: 'your_instagram_activity/saved/saved_posts.json', data: Buffer.from(JSON.stringify(payload)) },
  ])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)
  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 1)
})

test('warnings from a partial parse are surfaced, not swallowed into a clean success', async () => {
  reset()
  // A row whose href is present but not http(s)-shaped never becomes an
  // "item" (see parseSavedPosts) — but a file that parses fine yet yields
  // nothing recognizable at all should warn, not silently report 0 imported
  // with no explanation.
  const payload = { saved_saved_media: [{ title: 'x', string_map_data: {} }] }
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 0)
  assert.ok(texts(sent.json().warnings).length > 0, 'a no-recognizable-posts file must produce a warning')
})

// A future/misbehaving importer that omits `warnings` (or returns something
// that isn't an array) must not turn into a 500 on the .push() calls below.
test('an importer returning non-array warnings is guarded against, not trusted blindly', async () => {
  reset()
  importerOverride = {
    name: 'fake',
    parse: () => ({ items: [], collections: [], warnings: undefined }),
    deriveItem: item => ({ type: 'link', title: 'x', url: item.url, tags: [] }),
  }
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'whatever.json', data: b64({ anything: true }) }), res)
  assert.equal(sent.code, 200)
  assert.deepEqual(sent.json().warnings, [])
})

// Nothing half-done: an import that fails on its last item used to leave the
// others in memory, and a retry then skipped them as already saved.
test('an import of 500 that fails on the last item saves none, and a retry imports them all', async () => {
  reset()
  db().exec(`CREATE TRIGGER full BEFORE INSERT ON items WHEN NEW.url LIKE '%LAST%'
    BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
  const zip = savedPostsAndCollectionsZip(
    [...Array.from({ length: 499 }, (_, i) => post('natgeo', `CODE${i}`)), post('natgeo', 'LAST')],
    [{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/p/CODE1/' }] }],
  )
  const payload = { name: 'export.zip', data: zip.toString('base64') }
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq(payload), res)
  assert.equal(sent.code, 500)
  assert.equal(sent.json().code, 'import_rolled_back')
  assert.match(text(sent.json().error), /disk is full/)
  assert.deepEqual([notes().length, all().length, jobs().length], [0, 0, 0])

  db().exec('DROP TRIGGER full')
  const { res: again, sent: retried } = mockRes()
  await handleImport(me(), fakeReq(payload), again)
  assert.equal(retried.json().imported, 500)
  assert.equal(retried.json().skipped, 0)
  assert.equal(jobs().length, 500)
})

test('empty/missing data -> 400', async () => {
  reset()
  const { res: res1, sent: sent1 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json' }), res1)
  assert.equal(sent1.code, 400)

  const { res: res2, sent: sent2 } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: '' }), res2)
  assert.equal(sent2.code, 400)
})

// The router answers both of these as what they are (BadBody in lib/http.ts).
test('a literal JSON `null` body is refused as a bad body, not a server error', async () => {
  reset()
  await assert.rejects(handleImport(me(), fakeReq('null'), mockRes().res), { code: 'invalid_input' })
})

test('an oversized upload is refused as too large, not a server error', async () => {
  reset()
  // Body text itself (not just the decoded file) exceeds BODY_LIMIT.
  const huge = 'x'.repeat(65 * 1024 * 1024)
  await assert.rejects(handleImport(me(), fakeReq(`{"name":"a.json","data":"${huge}"}`), mockRes().res), {
    code: 'too_large',
  })
})

test('two imports at once: the second sees everything the first saved', async () => {
  reset()
  const payload = { name: 'saved_posts.json', data: b64(savedPostsPayload([post('natgeo', 'AAA111')])) }
  const one = mockRes()
  const two = mockRes()
  await Promise.all([handleImport(me(), fakeReq(payload), one.res), handleImport(me(), fakeReq(payload), two.res)])
  assert.deepEqual([one.sent.code, two.sent.code], [200, 200])
  assert.deepEqual([one.sent.json().imported, two.sent.json().skipped], [1, 1])
  assert.equal(notes().length, 1)
})

// --- Multi-file uploads, source tagging, and order-independent collections ---
// An Instagram export hands you saved_posts.json and saved_collections.json as
// two separate files. Before this, /api/v1/imports took exactly one upload, so the
// only way to get Spaces was to send the whole ZIP — and a collections file
// imported on its own was rejected outright as "not a recognized export".

function collectionsPayload(rows: unknown[]) {
  return { saved_saved_collections: rows }
}

test('multi-file: posts and collections uploaded as two loose JSON files create Spaces', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        {
          name: 'saved_posts.json',
          data: b64(savedPostsPayload([post('chefsteps', 'DEF456', 1718000000, { path: 'reel' })])),
        },
        {
          name: 'saved_collections.json',
          data: b64(
            collectionsPayload([{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/reel/DEF456/' }] }]),
          ),
        },
      ],
    }),
    res,
  )

  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 1)
  assert.equal(sent.json().spaces, 1)
  assert.deepEqual(sent.json().warnings, [])
  const space = all().find(s => s.name === 'Recipes')
  assert.ok(space, 'a Space named after the IG collection was created')
  assert.deepEqual(space.itemIds, [notes()[0].id])
})

test('order-independent: a collections file imported AFTER its posts still fills the Space', async () => {
  reset()
  const { res: first, sent: firstSent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        {
          name: 'saved_posts.json',
          data: b64(savedPostsPayload([post('chefsteps', 'DEF456', 1718000000, { path: 'reel' })])),
        },
      ],
    }),
    first,
  )
  assert.equal(firstSent.json().imported, 1)
  assert.equal(firstSent.json().spaces, 0, 'no collections file yet, so no Spaces')
  const itemId = notes()[0].id

  // A separate request, later. The posts are already in the store, so
  // membership has to resolve through the existing-notes url index.
  const { res: second, sent: secondSent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        {
          name: 'saved_collections.json',
          data: b64(
            collectionsPayload([{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/reel/DEF456/' }] }]),
          ),
        },
      ],
    }),
    second,
  )

  assert.equal(secondSent.code, 200)
  assert.equal(secondSent.json().imported, 0)
  assert.equal(secondSent.json().spaces, 1)
  const space = all().find(s => s.name === 'Recipes')
  assert.ok(space, 'the Space the import filed into went missing')
  assert.deepEqual(space.itemIds, [itemId])
})

test('collections-only: members with no saved post are reported, not silently dropped', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        {
          name: 'saved_collections.json',
          data: b64(
            collectionsPayload([
              {
                title: 'Recipes',
                list: [
                  { href: 'https://www.instagram.com/reel/DEF456/' },
                  { href: 'https://www.instagram.com/p/GHI789/' },
                ],
              },
            ]),
          ),
        },
      ],
    }),
    res,
  )

  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 0)
  assert.equal(sent.json().spaces, 0, 'nothing resolved, so no Space was touched')
  assert.ok(
    texts(sent.json().warnings).includes(
      "2 item(s) in these collections aren't saved yet — import saved_posts.json too.",
    ),
    `expected an unresolved-members warning, got ${JSON.stringify(texts(sent.json().warnings))}`,
  )
})

test('collections: a post in two collections counts once in the unresolved warning', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        {
          name: 'saved_collections.json',
          data: b64(
            collectionsPayload([
              { title: 'Recipes', list: [{ href: 'https://www.instagram.com/reel/DEF456/' }] },
              { title: 'Favorites', list: [{ href: 'https://www.instagram.com/reel/DEF456/' }] },
            ]),
          ),
        },
      ],
    }),
    res,
  )
  assert.ok(
    texts(sent.json().warnings).some(w => /^1 item\(s\)/.test(w)),
    JSON.stringify(texts(sent.json().warnings)),
  )
})

test('source tagging: an upload that is not that platform gets a source-specific error', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [{ name: 'bookmarks.json', data: b64({ nothing: 'here' }) }],
    }),
    res,
  )
  assert.equal(sent.code, 400)
  assert.equal(sent.json().code, 'import_source_mismatch')
  assert.match(text(sent.json().error), /Instagram/)
  assert.match(text(sent.json().error), /saved_posts\.json/)
})

test('source tagging: an unknown source names the ones that exist', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'myspace',
      files: [{ name: 'saved_posts.json', data: b64(savedPostsPayload([post('natgeo', 'AAA111')])) }],
    }),
    res,
  )
  assert.equal(sent.code, 400)
  assert.match(text(sent.json().error), /Unknown import source/)
  assert.match(text(sent.json().error), /instagram/)
})

test('multi-file: two uploads carrying the same path do not overwrite each other', async () => {
  reset()
  const { res, sent } = mockRes()
  // Meta splits large exports into parts, each with its own saved_posts.json.
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        { name: 'saved_posts.json', data: b64(savedPostsPayload([post('natgeo', 'AAA111')])) },
        { name: 'saved_posts.json', data: b64(savedPostsPayload([post('chefsteps', 'BBB222')])) },
      ],
    }),
    res,
  )
  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 2, 'both parts were read, not just the last one')
})

test('multi-file: a ZIP and a loose JSON in one request are merged', async () => {
  reset()
  const zip = makeZip([
    {
      name: 'your_instagram_activity/saved/saved_posts.json',
      data: Buffer.from(JSON.stringify(savedPostsPayload([post('chefsteps', 'DEF456', 1718000000, { path: 'reel' })]))),
    },
  ])
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        { name: 'export.zip', data: zip.toString('base64') },
        {
          name: 'saved_collections.json',
          data: b64(
            collectionsPayload([{ title: 'Recipes', list: [{ href: 'https://www.instagram.com/reel/DEF456/' }] }]),
          ),
        },
      ],
    }),
    res,
  )
  assert.equal(sent.code, 200)
  assert.equal(sent.json().imported, 1)
  assert.equal(sent.json().spaces, 1)
})

test('multi-file: too many files is refused before anything is decoded', async () => {
  reset()
  const { res, sent } = mockRes()
  const files = Array.from({ length: 1001 }, () => ({ name: 'saved_posts.json', data: b64(savedPostsPayload([])) }))
  await handleImport(me(), fakeReq({ source: 'instagram', files }), res)
  assert.equal(sent.code, 400)
  assert.match(text(sent.json().error), /Too many files/)
  assert.equal(notes().length, 0)
})

test('an import of 120 loose files is accepted past the old cap of 20', async () => {
  reset()
  const { res, sent } = mockRes()
  const files = Array.from({ length: 120 }, (_, i) => ({ name: `f${i}.json`, data: b64({}) }))
  await handleImport(me(), fakeReq({ files }), res)
  assert.equal(sent.code, 400)
  // Not "Expected an Instagram data export": five other sources sniff too.
  assert.equal(
    text(sent.json().error),
    'Not a recognized export. Expected one of: instagram, tiktok, pocket, raindrop, omnivore, mymind.',
  )
})

// --- TikTok ---------------------------------------------------------------

test('tiktok: an export imports as videos, and its three URL forms dedup to one note', async () => {
  reset()
  const exportJson = {
    'Likes and Favorites': {
      'Favorite Videos': {
        FavoriteVideoList: [
          { Date: '2025-08-09 10:20:53', Link: 'https://www.tiktokv.com/share/video/7325881953608158497/' },
        ],
      },
      'Like List': {
        ItemFavoriteList: [{ Date: '2025-01-01 00:00:00', Link: 'https://www.tiktokv.com/share/video/999/' }],
      },
    },
  }
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({ source: 'tiktok', files: [{ name: 'user_data_tiktok.json', data: b64(exportJson) }] }),
    res,
  )
  assert.equal(sent.code, 200)
  assert.equal(sent.json().importer, 'tiktok')
  assert.equal(sent.json().imported, 1, 'the Like List is not imported')
  assert.equal(notes()[0].type, 'video')
  assert.deepEqual(notes()[0].tags, ['tiktok'])
  assert.equal(notes()[0].url, 'https://www.tiktok.com/video/7325881953608158497')

  // The same video saved by hand from the app carries the @handle form. A
  // second import must recognise it as already saved, not store it twice.
  const { res: again, sent: againSent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'tiktok',
      files: [
        {
          name: 'user_data_tiktok.json',
          data: b64({
            'Likes and Favorites': {
              'Favorite Videos': {
                FavoriteVideoList: [
                  { Date: '2025-08-09 10:20:53', Link: 'https://www.tiktok.com/@someone/video/7325881953608158497' },
                ],
              },
            },
          }),
        },
      ],
    }),
    again,
  )
  assert.equal(againSent.json().imported, 0)
  assert.equal(againSent.json().skipped, 1)
  assert.equal(notes().length, 1)
})

test('tiktok: an Instagram export dropped on the TikTok source is refused by name', async () => {
  reset()
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'tiktok',
      files: [{ name: 'saved_posts.json', data: b64(savedPostsPayload([post('natgeo', 'AAA111')])) }],
    }),
    res,
  )
  assert.equal(sent.code, 400)
  assert.equal(sent.json().code, 'import_source_mismatch')
  assert.match(text(sent.json().error), /TikTok/)
  assert.equal(notes().length, 0)
})

test('bulk: filing many memberships into one Space files them all', async () => {
  reset()
  const rows = Array.from({ length: 50 }, (_, i) => post('natgeo', `CODE${i}`))
  const hrefs = rows.map((_, i) => ({ href: `https://www.instagram.com/p/CODE${i}/` }))
  const { res, sent } = mockRes()
  await handleImport(
    me(),
    fakeReq({
      source: 'instagram',
      files: [
        { name: 'saved_posts.json', data: b64(savedPostsPayload(rows)) },
        { name: 'saved_collections.json', data: b64({ saved_saved_collections: [{ title: 'Recipes', list: hrefs }] }) },
      ],
    }),
    res,
  )

  assert.equal(sent.json().imported, 50)
  assert.equal(sent.json().spaces, 1)
  const recipes = all().find(s => s.name === 'Recipes')
  assert.ok(recipes, 'the Space the 50 memberships were filed into went missing')
  assert.equal(recipes.itemIds.length, 50)
})

test('bulk: a no-op re-import writes the Space row zero times', async () => {
  reset()
  const rows = Array.from({ length: 10 }, (_, i) => post('natgeo', `CODE${i}`))
  const hrefs = rows.map((_, i) => ({ href: `https://www.instagram.com/p/CODE${i}/` }))
  const payload = {
    source: 'instagram',
    files: [
      { name: 'saved_posts.json', data: b64(savedPostsPayload(rows)) },
      { name: 'saved_collections.json', data: b64({ saved_saved_collections: [{ title: 'Recipes', list: hrefs }] }) },
    ],
  }
  await handleImport(me(), fakeReq(payload), mockRes().res)
  const before = spaces.spacesRev(u)
  const { res: again, sent: againSent } = mockRes()
  await handleImport(me(), fakeReq(payload), again)
  assert.equal(againSent.json().skipped, 10)
  assert.equal(spaces.spacesRev(u), before)
})

// Covers both writers of the field at once: the importer's own per-item
// stamp and the route's whole-batch override of it. `importedAt` was
// persisted on every imported note and sent to the client, and nothing has
// read it since c85c793 replaced sortNotes' 'added' order — which was its
// only reader — with the newest/oldest createdAt sort. The incident that
// override existed for (a bulk import's OLDEST items at the top of the
// board, each captioned "8 months ago") is still fixed, by the board's
// insertion-order tiebreak; see the comment there.
test('an imported note is stamped with no arrival time — nothing reads one', async () => {
  reset()
  const payload = savedPostsPayload([post('natgeo', 'AAA111', 1718000000)])
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), mockRes().res)

  assert.equal(notes()[0].importedAt, null)
})

test('a Raindrop import files its folders into Spaces, and a re-import does not duplicate them', async () => {
  reset()
  const csv = [
    'id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite',
    '1,A,,,https://example.org/a,Design / Artists,,2026-09-20T10:15:00.000Z,,,false',
    '2,B,,,https://example.org/b,Unsorted,,2026-09-20T10:15:00.000Z,,,false',
  ].join('\n')
  const payload = { name: 'Raindrop.csv', data: Buffer.from(csv).toString('base64') }
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq(payload), res)

  assert.equal(sent.json().importer, 'raindrop')
  assert.equal(sent.json().imported, 2)
  assert.deepEqual(
    all().map(s => s.name),
    ['Design / Artists'],
  )
  assert.equal(all()[0].itemIds.length, 1)

  await handleImport(me(), fakeReq(payload), mockRes().res)
  assert.equal(all().length, 1, 're-import must not mint a second Space')
  assert.equal(all()[0].itemIds.length, 1)
})

// ---- a link already saved ---------------------------------------------------

test('an import skips a link saved by hand and still files it', async () => {
  reset()
  const mine = save({ url: 'https://www.instagram.com/p/AAA111/', note: 'mine', createdAt: '2024-01-01T00:00:00.000Z' })
  const zip = savedPostsAndCollectionsZip(
    [post('natgeo', 'AAA111')],
    [{ title: 'Reads', list: [{ href: 'https://www.instagram.com/p/AAA111/' }] }],
  )
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'export.zip', data: zip.toString('base64') }), res)
  assert.deepEqual([sent.json().imported, sent.json().skipped], [0, 1])
  assert.deepEqual(
    all().map(s => [s.name, s.itemIds]),
    [['Reads', [mine.id]]],
  )
  const after = getItem(u, mine.id)
  assert.deepEqual([after?.note, after?.createdAt], ['mine', '2024-01-01T00:00:00.000Z'])
})

test('a link imported with an old date stays in its place when saved again', async () => {
  reset()
  const { call } = await import('../../helpers/call.ts')
  const { initProvider } = await import('../../../apps/server/ai/index.ts')
  const { provider } = await import('../../helpers/providers.ts')
  await initProvider({}, { load: () => provider() })
  const in2021 = Date.parse('2021-06-01T00:00:00.000Z') / 1000
  const payload = savedPostsPayload([post('natgeo', 'AAA111', in2021)])
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), mockRes().res)
  const r = await call('POST', '/api/v1/items', { url: 'https://www.instagram.com/p/AAA111/' })
  assert.equal(r.body.alreadySaved, true)
  assert.equal(notes().length, 1)
  assert.equal(getItem(u, notes()[0].id)?.createdAt, '2021-06-01T00:00:00.000Z')
})

// ---- a link in the trash ----------------------------------------------------

test('importing a link that is in the trash leaves it there', async () => {
  reset()
  const { id } = save({ url: 'https://www.instagram.com/p/AAA111/' })
  trashItem(u, id)
  const payload = savedPostsPayload([post('natgeo', 'AAA111')])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_posts.json', data: b64(payload) }), res)
  assert.deepEqual([sent.json().imported, sent.json().skipped], [0, 1])
  assert.deepEqual(
    listTrash(u).map(i => i.id),
    [id],
  )
  assert.equal(countItems(u), 0)
})

test('a collection naming a trashed link does not warn that it is not saved', async () => {
  reset()
  const gone = save({ url: 'https://www.instagram.com/p/AAA111/' })
  const kept = save({ url: 'https://www.instagram.com/p/BBB222/' })
  trashItem(u, gone.id)
  const list = ['AAA111', 'BBB222'].map(code => ({ href: `https://www.instagram.com/p/${code}/` }))
  const payload = collectionsPayload([{ title: 'Reads', list }])
  const { res, sent } = mockRes()
  await handleImport(me(), fakeReq({ name: 'saved_collections.json', data: b64(payload) }), res)
  assert.equal(sent.code, 200)
  assert.deepEqual(sent.json().warnings, [])
  assert.deepEqual(
    all().map(s => [s.name, s.itemIds]),
    [['Reads', [kept.id]]],
  )
  assert.deepEqual(
    listTrash(u).map(i => i.id),
    [gone.id],
  )
})
