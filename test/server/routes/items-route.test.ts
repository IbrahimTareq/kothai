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

// A citation opens its passage from the item itself (spec decision 2), and
// from a cold link too, so the item says where each of its passages is. Only
// when asked: an article's passages are its text again, and the phone polls
// the detail every few seconds.
test("an item's detail lists its passages with where they are, when asked", async () => {
  fresh()
  const { id } = save({ url: 'https://example.com/a', content: 'The whole article.', note: 'read on the train' })
  const item = record((await call('GET', `/api/v1/items/${id}?passages=1`)).body.item)
  const passages = item.passages as { id: unknown; kind: string }[]
  assert.deepEqual(
    passages.map(p => p.kind),
    ['card', 'note', 'body'],
  )
  assert.ok(passages.every(p => typeof p.id === 'number'))
  assert.deepEqual(
    { ...passages[2], id: 0 },
    { id: 0, kind: 'body', text: 'The whole article.', at: 0, page: null, foundId: null },
  )
  assert.equal(record((await call('GET', `/api/v1/items/${id}`)).body.item).passages, undefined)
  const edited = await call('PATCH', `/api/v1/items/${id}`, { note: 'read on the bus' })
  assert.equal(record(edited.body.item).passages, undefined)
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

test('the duplicates route is gone', async () => {
  fresh()
  const r = await call('GET', '/api/v1/items/duplicates')
  assert.deepEqual([r.status, r.body.code], [404, 'not_found'])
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
    [415, 'unsupported_file', 'Kothai saves images (JPEG, PNG, WebP, GIF), PDFs and audio (MP3, M4A, WAV, OGG).'],
  )
  const big = await send(Buffer.concat([await png(), Buffer.alloc(26 * 1024 * 1024)]))
  assert.deepEqual(
    [big.status, big.body.code, big.body.error],
    [413, 'too_large', 'That file is too big. Images can be up to 25 MB, PDFs up to 50 MB and audio up to 200 MB.'],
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

// ---- a link saved again -----------------------------------------------------

const { createKey } = await import('../../../apps/server/accounts/index.ts')
const board = async () => records((await call('GET', '/api/v1/items')).body.items).map(i => i.id)
const card = (id: unknown) => getItem(library.u, String(id))

test('a link saved twice is one card, in its first place', async () => {
  fresh()
  const a = save({ url: 'https://example.com/a', createdAt: '2024-01-01T00:00:00.000Z' })
  const b = record((await post({ url: 'https://example.com/b' })).body.item)
  const again = await post({ url: 'https://example.com/a' })
  assert.equal(again.body.alreadySaved, true)
  const item = record(again.body.item)
  assert.deepEqual([item.id, item.createdAt], [a.id, '2024-01-01T00:00:00.000Z'])
  assert.deepEqual(await board(), [b.id, a.id])
  assert.equal(countItems(library.u), 2)
})

test('forms of one link find one card; different links stay apart', async () => {
  const same = [
    ['http://example.com/a', 'https://example.com/a'],
    ['https://example.com/a', 'https://www.example.com/a'],
    ['https://example.com/a', 'https://example.com/a/'],
    ['https://example.com/a', 'https://example.com/a#frag'],
    ['https://example.com/a', 'https://example.com/a?utm_source=x'],
    ['https://example.com/a', 'https://example.com/a?fbclid=x'],
    ['https://www.instagram.com/p/CODE/', 'https://www.instagram.com/reel/CODE/?igsh=x'],
    ['https://www.tiktokv.com/share/video/1/', 'https://www.tiktok.com/@a/video/1'],
  ]
  const apart = [
    ['https://www.youtube.com/watch?v=AAA', 'https://www.youtube.com/watch?v=BBB'],
    ['https://example.com:8443/a', 'https://example.com:9999/a'],
    ['https://example.com/A', 'https://example.com/a'],
  ]
  for (const [pairs, alreadySaved] of [
    [same, true],
    [apart, false],
  ] as const)
    for (const [first, second] of pairs) {
      fresh()
      const one = record((await post({ url: first })).body.item)
      const two = await post({ url: second })
      assert.equal(two.body.alreadySaved, alreadySaved, `${first} ${second}`)
      assert.equal(record(two.body.item).id === one.id, alreadySaved, `${first} ${second}`)
      assert.equal(countItems(library.u), alreadySaved ? 1 : 2, `${first} ${second}`)
    }
})

test('a new note is added to the card’s note after a blank line', async () => {
  fresh()
  const { id } = record((await post({ url: 'https://example.com/a', note: 'first' })).body.item)
  const again = await post({ url: 'https://example.com/a', note: 'second' })
  assert.equal(record(again.body.item).note, 'first\n\nsecond')
  assert.equal(card(id)?.note, 'first\n\nsecond')
  assert.deepEqual(indexed('text:second'), [id])
})

test('an empty note, or one already there, changes nothing', async () => {
  fresh()
  const { id } = record((await post({ url: 'https://example.com/a', note: 'first' })).body.item)
  const rev = card(id)?.rev
  for (const note of ['  ', 'first']) await post({ url: 'https://example.com/a', note })
  assert.deepEqual([countItems(library.u), card(id)?.note, card(id)?.rev], [1, 'first', rev])
})

// The card was there before the share, so its client id is not on it: the
// retry finds the card by its link, and must not add the note a second time.
test('a retried save with a note adds it once', async () => {
  fresh()
  const { id } = save({ url: 'https://example.com/a' })
  const retry = { 'X-Kothai-Client-Id': 'share-3' }
  for (let i = 0; i < 2; i++) await call('POST', '/api/v1/items', { url: 'https://example.com/a', note: 'n' }, retry)
  assert.deepEqual([countItems(library.u), card(id)?.note], [1, 'n'])
})

test('two saves of one link at once leave one card', async () => {
  fresh()
  const [a, b] = await Promise.all([
    post({ url: 'https://example.com/a' }),
    post({ url: 'https://example.com/a', note: 'n' }),
  ])
  assert.deepEqual([a.body.alreadySaved, b.body.alreadySaved].sort(), [false, true])
  assert.equal(countItems(library.u), 1)
  assert.equal(card(record(a.body.item).id)?.note, 'n')
})

test('the page is read again only when it was last read over a day ago', async () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  for (const [fetchedAt, fetched] of [
    [ago(2 * 86_400_000), true],
    [ago(3_600_000), false],
    [null, true],
  ] as const) {
    fresh()
    save({ url: 'https://example.com/a', fetchedAt })
    await post({ url: 'https://example.com/a' })
    assert.deepEqual(
      jobs()
        .filter(j => j.kind === 'fetch')
        .map(j => j.reason),
      fetched ? ['save'] : [],
      String(fetchedAt),
    )
  }
})

test('a deleted card is not “already saved”: saving its link brings it back from the trash', async () => {
  fresh()
  const first = record((await post({ url: 'https://example.com/a' })).body.item)
  await call('DELETE', `/api/v1/items/${first.id}`)
  const again = await post({ url: 'https://example.com/a' })
  assert.equal(again.body.alreadySaved, false)
  assert.equal(record(again.body.item).id, first.id)
  assert.equal(countItems(library.u), 1)
})

// Ruled in piece 1's handover: the phone must say "Already saved", so a leaked
// key learns that a link exists, and never its card.
test('a save key learns only that the link was already saved', async () => {
  fresh()
  const { id } = save({ url: 'https://example.com/a', note: 'private' })
  const { token } = createKey(library.u, 'Shortcut', 'save')
  const r = await call('POST', '/api/v1/items', { url: 'https://example.com/a' }, { authorization: `Bearer ${token}` })
  assert.deepEqual(r.body, { id, alreadySaved: true })
})

test('editing a long note keeps it whole', async () => {
  fresh()
  const note = 'word '.repeat(900)
  const { id } = save({ url: 'https://example.com/a', note })
  await call('PATCH', `/api/v1/items/${id}`, { note: `char${note.slice(4)}` })
  assert.equal(card(id)?.note, `char${note.slice(4)}`)
})
