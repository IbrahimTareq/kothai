// saveCapture is the single save path: the item written immediately, its first
// job queued with it. Both callers (the HTTP route and Telegram) go through
// here, so these tests pin the shape both depend on.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { model, reset, u, UPLOADS } from '../helpers/work.ts'
import { saveCapture } from '../../apps/server/capture.ts'
import { countItems } from '../../apps/server/core/db/items.ts'
import { db } from '../../apps/server/core/db/open.ts'
import { removeItem } from '../../apps/server/core/remove-item.ts'
import { toItem } from '../../apps/server/routes/wire.ts'
import { indexed, jobs } from '../helpers/library.ts'

beforeEach(reset)

const save = async (...a: Parameters<typeof saveCapture>) => (await saveCapture(...a)).item
const kinds = (id: string) =>
  jobs()
    .filter(j => j.item === id)
    .map(j => j.kind)
// What the route will hand over: a file it streamed into uploads.
const upload = (bytes: Buffer) => {
  const file = path.join(UPLOADS, `.tmp-${randomUUID()}`)
  writeFileSync(file, bytes)
  return file
}
const png = () =>
  sharp({ create: { width: 10, height: 10, channels: 3, background: '#c33' } })
    .png()
    .toBuffer()

test('a link becomes a pending item, and its page is queued ahead of any import', async () => {
  const note = await save(u, { kind: 'link', url: 'https://example.com/a' })
  assert.deepEqual([note.type, note.url, note.pending], ['link', 'https://example.com/a', true])
  assert.deepEqual(jobs(), [{ item: note.id, kind: 'fetch', reason: 'save', priority: 30 }])
})

test('a link to a video host is saved as a video', async () => {
  assert.equal((await save(u, { kind: 'link', url: 'https://youtu.be/abc123' })).type, 'video')
})

test('the note that came with it is kept', async () => {
  assert.equal((await save(u, { kind: 'link', url: 'https://example.com/a', note: 'for later' })).note, 'for later')
})

test('an item is never saved without the job that fetches it', async () => {
  db().exec("CREATE TRIGGER full BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'disk is full'); END")
  await assert.rejects(save(u, { kind: 'link', url: 'https://example.com/a' }), /disk is full/)
  assert.equal(countItems(u), 0)
})

test('it can be found by its address and its note before any work has run', async () => {
  const { id } = await save(u, { kind: 'link', url: 'https://ouagadougou.example/a', note: 'for later' })
  assert.deepEqual([indexed('text:ouagadougou'), indexed('text:later')], [[id], [id]])
})

test('a note is saved with its first line as the title and goes straight to labelling', async () => {
  const note = await save(u, { kind: 'note', text: '  Shopping\n- eggs\n' })
  assert.deepEqual([note.type, note.title, note.note, note.url], ['note', 'Shopping', 'Shopping\n- eggs', null])
  assert.deepEqual(kinds(note.id), ['label'])
  model.on.llm = false
  assert.deepEqual(kinds((await save(u, { kind: 'note', text: 'Shopping' })).id), ['index'])
})

test('a note’s title is its first line, cut at 120 characters', async () => {
  assert.equal((await save(u, { kind: 'note', text: `\n\n${'x'.repeat(200)}\nmore` })).title, 'x'.repeat(120))
})

test('a note keeps 100,000 characters; a link’s note still stops at 4,000', async () => {
  assert.equal((await save(u, { kind: 'note', text: 'x'.repeat(100_001) })).note.length, 100_000)
  const link = await save(u, { kind: 'link', url: 'https://example.com/a', note: 'x'.repeat(5000) })
  assert.equal(link.note.length, 4000)
})

test('an image is moved into uploads as its original, gets a thumb, and is described next', async () => {
  const file = upload(await png())
  const item = await save(u, { kind: 'file', type: 'image', ext: 'png', path: file, name: 'Beach day.png' })
  assert.equal(existsSync(file), false)
  assert.deepEqual([item.type, item.title, item.url], ['image', 'Beach day', null])
  assert.equal(item.original?.name, `orig-${item.id}.png`)
  assert.ok(item.original && existsSync(path.join(UPLOADS, item.original.name)))
  assert.ok(item.thumb && existsSync(path.join(UPLOADS, item.thumb.name)))
  assert.equal(item.thumb.ratio, 1)
  assert.equal(toItem(item).file, `/api/v1/files/${item.original.id}`)
  assert.deepEqual(kinds(item.id), ['describe'])
})

test('a PDF is kept as its original and titled from its file name', async () => {
  const file = upload(Buffer.from('%PDF-1.4\n%%EOF\n'))
  const item = await save(u, { kind: 'file', type: 'pdf', ext: 'pdf', path: file, name: 'Tax return 2026.pdf' })
  assert.deepEqual([item.type, item.title, item.thumb], ['pdf', 'Tax return 2026', null])
  assert.equal(item.original?.name, `orig-${item.id}.pdf`)
  assert.ok(existsSync(path.join(UPLOADS, item.original.name)))
  assert.equal(existsSync(file), false)
  assert.deepEqual(kinds(item.id), ['read'], 'its text is read first')
})

test('a file with no name to go by is called what it is', async () => {
  const pdf = await save(u, { kind: 'file', type: 'pdf', ext: 'pdf', path: upload(Buffer.from('%PDF')), name: '.pdf' })
  const image = await save(u, { kind: 'file', type: 'image', ext: 'png', path: upload(await png()), name: '' })
  assert.deepEqual([pdf.title, image.title], ['Untitled PDF', 'Untitled image'])
})

test('a client id seen before answers with its item and saves nothing', async () => {
  const first = await saveCapture(u, { kind: 'note', text: 'once' }, { clientId: 'phone-1' })
  const before = jobs()
  const again = await saveCapture(u, { kind: 'note', text: 'twice' }, { clientId: 'phone-1' })
  assert.deepEqual([first.alreadySaved, again.alreadySaved, again.item.id], [false, true, first.item.id])
  assert.equal(again.item.note, 'once')
  assert.equal(countItems(u), 1)
  assert.deepEqual(jobs(), before)
})

test('a retried upload leaves no copy of its file behind', async () => {
  await saveCapture(
    u,
    { kind: 'file', type: 'pdf', ext: 'pdf', path: upload(Buffer.from('%PDF')), name: 'a.pdf' },
    { clientId: 'c' },
  )
  const kept = readdirSync(UPLOADS).sort()
  const file = upload(Buffer.from('%PDF'))
  const again = await saveCapture(
    u,
    { kind: 'file', type: 'pdf', ext: 'pdf', path: file, name: 'a.pdf' },
    { clientId: 'c' },
  )
  assert.equal(again.alreadySaved, true)
  assert.deepEqual(readdirSync(UPLOADS).sort(), kept)
})

// The unique index keeps a deleted item's client id, so deleting must free it.
test('a client id whose item was deleted saves again', async () => {
  const { item } = await saveCapture(u, { kind: 'note', text: 'once' }, { clientId: 'phone-1' })
  await removeItem(u, item.id)
  const again = await saveCapture(u, { kind: 'note', text: 'again' }, { clientId: 'phone-1' })
  assert.deepEqual([again.alreadySaved, again.item.note], [false, 'again'])
})

test('a save that fails part-way leaves no file behind', async () => {
  const kept = readdirSync(UPLOADS).sort()
  const file = upload(await png())
  db().exec("CREATE TRIGGER full BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'disk is full'); END")
  await assert.rejects(save(u, { kind: 'file', type: 'image', ext: 'png', path: file, name: 'a.png' }), /disk is full/)
  assert.equal(countItems(u), 0)
  assert.deepEqual(readdirSync(UPLOADS).sort(), kept)
})

// Its header decodes, so the upload let it through; its pixels do not, and the
// thumb is where that showed, as a 500 with sharp's own message.
// sharp's message goes to the log, not to the person: the refusal alone left
// no trace of why.
test('an image whose pixels do not decode is refused, not a 500', async t => {
  const logged = t.mock.method(console, 'error', () => {}).mock
  const kept = readdirSync(UPLOADS).sort()
  const good = await png()
  const ihdrEnd = 8 + 25 // the signature, then IHDR's length, type, 13 bytes and CRC
  const idat = Buffer.from('0000000a49444154deadbeefdeadbeefdead00000000', 'hex')
  const file = upload(Buffer.concat([good.subarray(0, ihdrEnd), idat, good.subarray(-12)]))
  await assert.rejects(save(u, { kind: 'file', type: 'image', ext: 'png', path: file, name: 'a.png' }), {
    code: 'unsupported_file',
    message: 'Kothai saves images (JPEG, PNG, WebP, GIF) and PDFs.',
  })
  assert.match(
    logged.calls.map(c => c.arguments.join(' ')).join('\n'),
    /\[capture\] could not make a thumb of orig-[\w-]+\.png: .*png/i,
  )
  assert.equal(countItems(u), 0)
  assert.deepEqual(readdirSync(UPLOADS).sort(), kept)
})
