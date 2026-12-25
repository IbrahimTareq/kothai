// GET /files/:id: the pictures items and chats own, and nobody else's.
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const DATA = mkdtempSync(path.join(os.tmpdir(), 'kothai-files-'))
process.env.KOTHAI_DATA_DIR = DATA
const UPLOADS = path.join(DATA, 'uploads')
mkdirSync(UPLOADS)
const { call } = await import('../../helpers/call.ts')
const { record, records } = await import('../../helpers/http.ts')
const library = await import('../../helpers/library.ts')
const { fresh, save } = library
const { emptyTrash } = await import('../../../apps/server/bringback/trash.ts')
const { listTrash } = await import('../../../apps/server/core/db/trash.ts')
const { setOriginal, setThumb } = await import('../../../apps/server/core/db/files.ts')
const { db } = await import('../../../apps/server/core/db/open.ts')
const chats = await import('../../../apps/server/core/db/chats.ts')

// What an audio file says of itself depends on whether a speech model is on.
const { initProvider } = await import('../../../apps/server/ai/index.ts')
const { provider } = await import('../../helpers/providers.ts')
await initProvider({}, { load: () => provider() })

const put = (name: string, bytes = name) => writeFileSync(path.join(UPLOADS, name), bytes)
const thumbOf = async (id: string) => String(record((await call('GET', `/api/v1/items/${id}`)).body.item).thumb)

test('a picture is served as one, kept for the person alone, and revalidated', async () => {
  fresh()
  put('meta-a.jpg')
  const { id } = save({ thumb: 'meta-a.jpg' })
  const url = await thumbOf(id)
  const r = await call('GET', url)
  assert.deepEqual([r.status, r.text], [200, 'meta-a.jpg'])
  assert.equal(r.headers.get('content-type'), 'image/jpeg')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.match(r.headers.get('cache-control') ?? '', /^private, max-age=3600/)
  const again = await call('GET', url, undefined, { 'if-none-match': r.headers.get('etag') ?? '' })
  assert.deepEqual([again.status, again.text], [304, ''])
})

// The id outlives the picture: old chats refer to it.
test('a picture replaced under the same id is sent again', async () => {
  fresh()
  put('meta-b.jpg', 'before')
  const { id } = save({ thumb: 'meta-b.jpg' })
  const url = await thumbOf(id)
  const etag = (await call('GET', url)).headers.get('etag') ?? ''
  put('meta-b.png', 'after!')
  utimesSync(path.join(UPLOADS, 'meta-b.png'), new Date(), new Date(Date.now() + 5000))
  setThumb(library.u, id, { name: 'meta-b.png', ratio: null })
  assert.equal(await thumbOf(id), url)
  const r = await call('GET', url, undefined, { 'if-none-match': etag })
  assert.deepEqual([r.status, r.text, r.headers.get('content-type')], [200, 'after!', 'image/png'])
})

// A restored backup is a file anyone could have made, and names its own pictures.
test('a file that is not a picture is never opened as a page', async () => {
  fresh()
  for (const name of ['x.html', 'x.svg', 'x.js', 'x']) {
    put(name, '<script>alert(1)</script>')
    const { id } = save({ thumb: name })
    const r = await call('GET', await thumbOf(id))
    assert.deepEqual([r.status, r.headers.get('content-type')], [200, 'application/octet-stream'], name)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  }
})

// Shown in the browser's own viewer, sandboxed so a script inside it runs as
// nobody. A restored backup brings its own files rows, roles included, so the
// role and the name prove nothing on their own: the bytes are looked at too.
test('only an original whose bytes are a PDF is shown inline', async () => {
  fresh()
  const served = async (name: string, bytes: string, role: 'original' | 'thumb' = 'original') => {
    put(name, bytes)
    const { id } = save({ type: 'pdf', url: null })
    if (role === 'original') setOriginal(library.u, id, name)
    else setThumb(library.u, id, { name, ratio: null })
    const item = record((await call('GET', `/api/v1/items/${id}`)).body.item)
    const r = await call('GET', String(role === 'original' ? item.file : item.thumb))
    assert.equal(r.status, 200, name)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', name)
    return [
      r.headers.get('content-type'),
      r.headers.get('content-disposition'),
      r.headers.get('content-security-policy'),
    ]
  }
  const pdf = '%PDF-1.4\n%%EOF\n'
  assert.deepEqual(await served('orig-a.pdf', pdf), ['application/pdf', 'inline', 'sandbox'])
  const download = ['application/octet-stream', null, null]
  assert.deepEqual(await served('x.pdf', pdf, 'thumb'), download, 'a thumb')
  assert.deepEqual(await served('orig-b.html', pdf), download, 'not named a PDF')
  assert.deepEqual(await served('orig-c.pdf', '<script>alert(1)</script>'), download, 'not a PDF inside')
})

// Shown inline with no name, a PDF downloaded from the browser's viewer was
// saved under its id.
test('a PDF shown inline keeps its title as its file name', async () => {
  fresh()
  const named = async (title: string) => {
    put('orig-d.pdf', '%PDF-1.4\n%%EOF\n')
    const { id } = save({ type: 'pdf', url: null, title })
    setOriginal(library.u, id, 'orig-d.pdf')
    const item = record((await call('GET', `/api/v1/items/${id}`)).body.item)
    return (await call('GET', String(item.file))).headers.get('content-disposition')
  }
  assert.equal(
    await named('Lease: 2027 / "final" (signed) — résumé'),
    "inline; filename*=UTF-8''Lease%202027%20final%20%28signed%29%20%E2%80%94%20r%C3%A9sum%C3%A9.pdf",
  )
  assert.equal(await named('  ?*  '), 'inline', 'nothing left to name it')
})

test('another person’s picture, an unknown one and one lost from the disk are all a 404', async () => {
  fresh()
  put('meta-c.jpg')
  const mine = await thumbOf(save({ thumb: 'meta-c.jpg' }).id)
  db().exec(`INSERT INTO users (id, created_at) VALUES ('other', '9999')`)
  db().exec(`UPDATE files SET user_id = 'other'`)
  assert.equal((await call('GET', mine)).body.code, 'not_found')
  assert.equal((await call('GET', '/api/v1/files/nope')).status, 404)
  const lost = await thumbOf(save({ thumb: 'never-written.jpg' }).id)
  assert.equal((await call('GET', lost)).status, 404)
})

test('an old chat shows the picture asked about and the cards cited, by id', async () => {
  fresh()
  put('asked.png')
  put('meta-d.jpg')
  const item = save({ title: 'Cited', thumb: 'meta-d.jpg', note: 'mine' })
  const { id } = chats.appendExchange(
    library.u,
    null,
    { text: 'q', image: 'asked.png' },
    { text: 'a', sources: [item] },
  )
  const chat = async () => record((await call('GET', `/api/v1/chats/${id}`)).body.chat)
  const [question, answer] = records((await chat()).messages)
  assert.equal((await call('GET', String(question.image))).text, 'asked.png')
  const [card] = records(answer.sources)
  assert.deepEqual([card.title, card.note, card.thumb], ['Cited', 'mine', await thumbOf(item.id)])
  await call('DELETE', `/api/v1/items/${item.id}`)
  const said = async () => records(records((await chat()).messages)[1].sources)[0]
  assert.equal((await said()).thumb, card.thumb, 'in the trash it still has its picture')
  await emptyTrash(library.u, listTrash(library.u)[0].deletedAt)
  const [stillAsked, stillSaid] = records((await chat()).messages)
  assert.equal((await call('GET', String(stillAsked.image))).text, 'asked.png')
  assert.deepEqual([records(stillSaid.sources)[0].title, records(stillSaid.sources)[0].thumb], ['Cited', null])
})

test('the old address of pictures is gone', async () => {
  put('meta-e.jpg')
  assert.notEqual((await call('GET', '/uploads/meta-e.jpg')).text, 'meta-e.jpg')
})

// ---- audio ---------------------------------------------------------------------

// A player asks for the part it is at: without ranges, Safari plays nothing and
// a tap at the fortieth minute downloads the first thirty-nine.
test('a part of an audio file can be asked for', async () => {
  fresh()
  const sound = `ID3${Array.from({ length: 500 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('')}`
  put('orig-e.mp3', sound)
  const { id } = save({ type: 'audio', url: null })
  setOriginal(library.u, id, 'orig-e.mp3')
  const url = String(record((await call('GET', `/api/v1/items/${id}`)).body.item).file)
  const ask = async (range?: string, more = {}) => {
    const r = await call('GET', url, undefined, { ...(range && { range }), ...more })
    return { ...r, part: r.headers.get('content-range'), length: r.headers.get('content-length') }
  }
  const whole = await ask()
  assert.deepEqual([whole.status, whole.text, whole.part], [200, sound, null])
  assert.deepEqual(
    [whole.headers.get('content-type'), whole.headers.get('accept-ranges'), whole.length],
    ['audio/mpeg', 'bytes', '503'],
  )
  const some = await ask('bytes=100-199')
  assert.deepEqual(
    [some.status, some.text, some.part, some.length],
    [206, sound.slice(100, 200), 'bytes 100-199/503', '100'],
  )
  assert.deepEqual(
    [(await ask('bytes=500-')).text, (await ask('bytes=500-9999')).part],
    [sound.slice(500), 'bytes 500-502/503'],
  )
  assert.equal((await ask('bytes=-3')).text, sound.slice(-3))
  const past = await ask('bytes=503-')
  assert.deepEqual([past.status, past.part], [416, 'bytes */503'])
  // Not one this answers: the whole, as if it had not been asked.
  for (const odd of ['bytes=5-2', 'bytes=0-1,5-6', 'pages=1-2', 'bytes=x'])
    assert.equal((await ask(odd)).status, 200, odd)
  // The rest of a file that has been replaced since is not the rest of this one.
  assert.equal((await ask('bytes=100-199', { 'if-range': '"another"' })).status, 200)
  assert.equal((await ask('bytes=100-199', { 'if-range': whole.headers.get('etag') ?? '' })).status, 206)
})

test('a file named audio is served as audio only when its bytes are', async () => {
  fresh()
  const type = async (name: string, bytes: string) => {
    put(name, bytes)
    const { id } = save({ type: 'audio', url: null })
    setOriginal(library.u, id, name)
    const item = record((await call('GET', `/api/v1/items/${id}`)).body.item)
    return (await call('GET', String(item.file))).headers.get('content-type')
  }
  assert.equal(await type('orig-f.wav', 'RIFF1234WAVEfmt '), 'audio/wav')
  assert.equal(await type('orig-f.ogg', 'OggS and so on'), 'audio/ogg')
  assert.equal(await type('orig-f.m4a', '\0\0\0 ftypM4A '), 'audio/mp4')
  assert.equal(await type('orig-f.mp3', '<script>alert(1)</script>'), 'application/octet-stream')
})
