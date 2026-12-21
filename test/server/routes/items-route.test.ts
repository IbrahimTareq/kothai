// One item: saving it, reading it, changing it, deleting it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

// Uploads of its own: a file save leaves files behind, and the tests below
// count them.
const DATA = mkdtempSync(path.join(os.tmpdir(), 'kothai-items-'))
process.env.KOTHAI_DATA_DIR = DATA
const UPLOADS = path.join(DATA, 'uploads')
mkdirSync(UPLOADS)
const { countItems, getItem } = await import('../../../apps/server/core/db/items.ts')

const { call } = await import('../../helpers/call.ts')
const { record, records } = await import('../../helpers/http.ts')
const library = await import('../../helpers/library.ts')
const { fresh, indexed, jobs, save } = library
const { initProvider } = await import('../../../apps/server/ai/index.ts')
const { provider } = await import('../../helpers/providers.ts')

// A save asks which models are on, so the provider is set up first, as the
// server does before it listens. None is on.
await initProvider({}, { load: () => provider() })

const post = (body: unknown) => call('POST', '/api/v1/items', body)

test('a link is saved with the person’s note, found at once, and its page is fetched next', async () => {
  fresh()
  const r = await post({ url: '  https://example.com/a ', note: 'read this on the train' })
  assert.equal(r.status, 200)
  const item = record(r.body.item)
  assert.deepEqual([item.url, item.note, item.pending], ['https://example.com/a', 'read this on the train', true])
  assert.equal(getItem(library.u, String(item.id))?.note, 'read this on the train')
  assert.deepEqual(indexed('text:train'), [item.id])
  assert.deepEqual(
    jobs().map(j => j.kind),
    ['fetch'],
  )
})

// Scripts send null for "none". The save must not be what that costs.
test('a note of null is no note', async () => {
  fresh()
  const r = await post({ url: 'https://example.com/c', note: null })
  assert.deepEqual([r.status, record(r.body.item).note], [200, ''])
})

// Kothai saves links only. The capture box refuses anything else first, so this
// is the rule for a client that skipped it.
test('anything but a link is refused, and nothing is saved', async () => {
  fresh()
  for (const url of ['a thought', 'const x = 1;', '', 'check out https://example.com']) {
    const r = await post({ url })
    assert.deepEqual([r.status, r.body.code], [400, 'links_only'], url)
  }
  assert.equal(countItems(library.u), 0)
})

test('a note is cut at 4000 characters, saved or edited', async () => {
  fresh()
  const long = 'x'.repeat(5000)
  const { id } = record((await post({ url: 'https://example.com/b', note: long })).body.item)
  assert.equal(getItem(library.u, String(id))?.note.length, 4000)
  await call('PATCH', `/api/v1/items/${id}`, { note: long })
  assert.equal(getItem(library.u, String(id))?.note.length, 4000)
})

test('a note card’s text is cut at 100,000 characters when edited', async () => {
  fresh()
  const { id } = save({ type: 'note', url: null })
  await call('PATCH', `/api/v1/items/${id}`, { note: 'x'.repeat(100_001) })
  assert.equal(getItem(library.u, id)?.note.length, 100_000)
})

test('one item by id comes with its text and what only its own page shows', async () => {
  fresh()
  const { id } = save({ url: 'https://example.com/a', content: 'The whole article.', imageText: 'a red door' })
  const item = record((await call('GET', `/api/v1/items/${id}`)).body.item)
  assert.deepEqual([item.text, item.textSource, item.imageText], ['The whole article.', 'page', 'a red door'])
  assert.deepEqual([item.tagsEdited, item.importedAt], [false, null])
})

test('an edited note and edited tags are found at once', async () => {
  fresh()
  const { id } = save()
  const r = await call('PATCH', `/api/v1/items/${id}`, { note: 'present for mum', tags: ['birthday'] })
  assert.deepEqual([record(r.body.item).note, record(r.body.item).tags], ['present for mum', ['birthday']])
  assert.deepEqual([indexed('text:mum'), indexed('text:birthday')], [[id], [id]])
  assert.equal((await call('PATCH', `/api/v1/items/${id}`, {})).body.code, 'nothing_to_update')
})

test('deleting an item that owns pictures removes it, and a second delete is a 404', async () => {
  fresh()
  const { id } = save({ thumb: 'thumb.png', slides: ['slide-1.png'] })
  assert.deepEqual((await call('DELETE', `/api/v1/items/${id}`)).body, { ok: true })
  assert.equal(countItems(library.u), 0)
  assert.equal((await call('DELETE', `/api/v1/items/${id}`)).body.code, 'not_found')
})

test('an item that is not there is a 404 whatever is asked of it', async () => {
  fresh()
  for (const [method, path, body] of [
    ['GET', '/nope', undefined],
    ['PATCH', '/nope', { note: 'x' }],
    ['DELETE', '/nope', {}],
    ['POST', '/nope/relabel', {}],
    ['POST', '/nope/slides', {}],
  ] as const) {
    const r = await call(method, `/api/v1/items${path}`, body)
    assert.deepEqual([r.status, r.body.code], [404, 'not_found'], `${method} ${path}`)
  }
})

test('/items/duplicates is the list of duplicates, not an item called that', async () => {
  fresh()
  save({ id: 'b', url: 'https://example.com/x?utm_source=y', createdAt: '2026-02-01T00:00:00.000Z' })
  save({ id: 'a', url: 'https://example.com/x', createdAt: '2026-01-01T00:00:00.000Z' })
  const { groups } = (await call('GET', '/api/v1/items/duplicates')).body
  assert.ok(Array.isArray(groups))
  assert.deepEqual(
    records(groups[0]).map(i => i.id),
    ['a', 'b'],
  )
})

// ---- notes and files --------------------------------------------------------

const png = () =>
  sharp({ create: { width: 10, height: 10, channels: 3, background: '#c33' } })
    .png()
    .toBuffer()
const send = (body: Buffer, headers: Record<string, string> = {}) =>
  call('POST', '/api/v1/items', body, { 'Content-Type': 'application/octet-stream', ...headers })
const left = () => readdirSync(UPLOADS).filter(f => f.startsWith('.tmp-'))

test('a note is saved from { text }', async () => {
  fresh()
  const r = await post({ text: 'Shopping\n- eggs' })
  assert.equal(r.status, 200)
  const item = record(r.body.item)
  assert.deepEqual(
    [item.type, item.title, item.note, r.body.alreadySaved],
    ['note', 'Shopping', 'Shopping\n- eggs', false],
  )
})

test('an image sent as octet-stream becomes an image card with its file', async () => {
  fresh()
  const r = await send(await png(), { 'X-Kothai-Filename': encodeURIComponent('Red square.png') })
  assert.equal(r.status, 200)
  const item = record(r.body.item)
  assert.deepEqual([item.type, item.title, r.body.alreadySaved], ['image', 'Red square', false])
  const original = getItem(library.u, String(item.id))?.original?.name ?? ''
  assert.ok(readdirSync(UPLOADS).includes(original), original)
  assert.deepEqual(left(), [])
})

test('the filename header names the card, never the file on disk', async () => {
  fresh()
  const r = await send(await png(), { 'X-Kothai-Filename': '..%2F..%2Fx.html' })
  const item = getItem(library.u, String(record(r.body.item).id))
  assert.equal(item?.title, '../../x')
  assert.match(item?.original?.name ?? '', /^orig-[\w-]+\.png$/)
  // Cut to 200 characters, and a name that is not percent-encoding is still a name.
  const long = await send(await png(), { 'X-Kothai-Filename': `${'a'.repeat(300)}.png` })
  assert.equal(record(long.body.item).title, 'a'.repeat(200))
  const odd = await send(await png(), { 'X-Kothai-Filename': '100%.png' })
  assert.equal(record(odd.body.item).title, '100%')
})

test('a HEIC photo, a ZIP and a 26 MB image are refused with their own messages', async () => {
  fresh()
  const heic = await send(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1'))
  assert.deepEqual(
    [heic.status, heic.body.code, heic.body.error],
    [415, 'heic', "Kothai can't read HEIC photos yet. Save it as JPEG first."],
  )
  const zip = await send(Buffer.from('PK\x03\x04rest of it', 'latin1'))
  assert.deepEqual(
    [zip.status, zip.body.code, zip.body.error],
    [415, 'unsupported_file', 'Kothai saves images (JPEG, PNG, WebP, GIF) and PDFs.'],
  )
  const big = await send(Buffer.concat([await png(), Buffer.alloc(26 * 1024 * 1024)]))
  assert.deepEqual(
    [big.status, big.body.code, big.body.error],
    [413, 'too_large', 'That file is too big. Images can be up to 25 MB, PDFs up to 50 MB.'],
  )
  assert.equal(countItems(library.u), 0)
  assert.deepEqual(left(), [])
})

test('an upload cut off by the cap leaves no file and no item', async () => {
  fresh()
  const before = readdirSync(UPLOADS)
  const r = await send(Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(51 * 1024 * 1024)]))
  assert.deepEqual([r.status, r.body.code], [413, 'too_large'])
  assert.equal(countItems(library.u), 0)
  assert.deepEqual(readdirSync(UPLOADS), before)
})

test('empty text and an empty file are refused', async () => {
  fresh()
  const blank = await post({ text: ' \n ' })
  assert.deepEqual([blank.status, blank.body.code, blank.body.error], [400, 'empty', 'Write something to save.'])
  const empty = await send(Buffer.alloc(0))
  assert.deepEqual([empty.status, empty.body.code, empty.body.error], [400, 'empty', "There's nothing in that file."])
  assert.equal(countItems(library.u), 0)
  assert.deepEqual(left(), [])
})

test('a client id sent twice saves once', async () => {
  fresh()
  const id = { 'X-Kothai-Client-Id': 'share-1' }
  const first = await call('POST', '/api/v1/items', { url: 'https://example.com/a' }, id)
  const again = await call('POST', '/api/v1/items', { url: 'https://example.com/a' }, id)
  assert.deepEqual([first.body.alreadySaved, again.body.alreadySaved], [false, true])
  assert.equal(record(again.body.item).id, record(first.body.item).id)
  assert.equal(countItems(library.u), 1)
  const long = await call(
    'POST',
    '/api/v1/items',
    { url: 'https://example.com/b' },
    { 'X-Kothai-Client-Id': 'x'.repeat(101) },
  )
  assert.deepEqual([long.status, long.body.code], [400, 'invalid_input'])
})

// Two tries of one share at the same moment, the phone's retry overtaking its
// first try: both get past the look-up for the client id before either is written.
test('a client id sent twice at once saves once, and the second file goes', async () => {
  fresh()
  const id = { 'X-Kothai-Client-Id': 'share-2' }
  const originals = () => readdirSync(UPLOADS).filter(f => f.startsWith('orig-')).length
  const before = originals()
  const [a, b] = await Promise.all([send(await png(), id), send(await png(), id)])
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.deepEqual([a.body.alreadySaved, b.body.alreadySaved].sort(), [false, true])
  assert.equal(record(a.body.item).id, record(b.body.item).id)
  assert.equal(countItems(library.u), 1)
  assert.deepEqual(left(), [])
  assert.equal(originals(), before + 1)
})
