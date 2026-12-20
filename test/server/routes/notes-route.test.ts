import test from 'node:test'
import assert from 'node:assert/strict'
import { listItems, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { queue } from '../../../apps/server/core/db/jobs.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { fresh, indexed, save, u } from '../../helpers/library.ts'
import { handleNotes, handleDeleteNote, handleUpdateNote } from '../../../apps/server/routes/notes.ts'
import { mockReq, mockRes, record, records } from '../../helpers/http.ts'

const urlOf = (qs: string) => new URL(`http://x/api/notes${qs}`)

test('paged /api/notes returns page, total, facets, pendingTotal', async () => {
  fresh()
  for (let i = 0; i < 5; i++) save({ type: 'link', content: `n${i}` })
  save({ type: 'video', url: 'https://www.instagram.com/reel/Z/', pending: true })
  const { res, sent } = mockRes()
  handleNotes(res, urlOf('?offset=0&limit=3'))
  const body = sent.json()
  const notes = records(body.notes)
  assert.equal(body.total, 6)
  assert.equal(notes.length, 3)
  assert.equal(body.offset, 0)
  assert.equal(body.pendingTotal, 1)
  assert.equal(record(record(body.facets).types).video, 1)
  assert.equal(notes[0].type, 'video', 'newest first — canonical order')
})

test('filters compose and facets ignore type/source narrowing', async () => {
  fresh()
  save({ type: 'link', content: 'makkah diary' })
  save({ type: 'video', url: 'https://www.instagram.com/reel/Y/', siteText: 'makkah' })
  const { res, sent } = mockRes()
  handleNotes(res, urlOf('?q=makkah&type=video&limit=10'))
  const body = sent.json()
  assert.equal(body.total, 1, 'total reflects the fully filtered set')
  assert.deepEqual(record(body.facets).types, { link: 1, video: 1 }, 'facets count the q-set only')
})

test('no-param request is paged with defaults (offset 0, limit 120)', async () => {
  fresh()
  for (let i = 0; i < 3; i++) save({ type: 'link', content: String(i) })
  const { res, sent } = mockRes()
  handleNotes(res, urlOf(''))
  const body = sent.json()
  assert.equal(records(body.notes).length, 3)
  assert.equal(body.total, 3)
  assert.equal(body.offset, 0)
  assert.ok('facets' in body)
  assert.ok('pendingTotal' in body)
})

test('?collection=<id> narrows to only the notes added to that collection', async () => {
  fresh()
  const a = save({ type: 'link', content: 'in the collection' })
  const b = save({ type: 'link', content: 'also in the collection' })
  save({ type: 'link', content: 'not in the collection' })

  const c = spaces.create(u, { name: 'Test Space' })
  spaces.addItem(u, c.id, a.id)
  spaces.addItem(u, c.id, b.id)

  const { res, sent } = mockRes()
  handleNotes(res, urlOf(`?collection=${c.id}&limit=10`))
  const body = sent.json()
  const notes = records(body.notes)
  assert.equal(body.total, 2, 'only the two notes added to the collection are counted')
  assert.equal(notes.length, 2)
  const ids = notes.map(n => n.id)
  assert.ok(ids.includes(a.id) && ids.includes(b.id))

  const missing = mockRes()
  handleNotes(missing.res, urlOf('?collection=does-not-exist&limit=10'))
  const missingBody = missing.sent.json()
  assert.equal(missingBody.total, 0, 'unknown collection id falls back to empty, not the full list')
  assert.equal(records(missingBody.notes).length, 0)
})

test('deleting a note that owns uploaded files still removes the note', async () => {
  // The single-note delete path cleans up the note's uploads on the way out.
  // No fixture here ever carried an upload, so that block never ran and a
  // broken UPLOAD_DIR read inside it stayed invisible — the note vanishes from
  // the store first, so a throw there is reported to the user as a 500 on a
  // delete that already happened.
  fresh()
  const note = save({
    type: 'link',
    content: 'has uploads',
    thumb: '/uploads/notes-route-thumb.png',
    slides: ['/uploads/notes-route-slide-1.png'],
  })
  const { res, sent } = mockRes()
  await handleDeleteNote(res, note.id)
  assert.equal(sent.code, 200)
  assert.deepEqual(sent.json(), { ok: true })
  assert.equal(listItems(u).length, 0)
})

// The list is what the grid renders, and the grid never reads a note's
// extracted article (up to 8,000 chars), its thumbnail description or its
// enrichment bookkeeping. Sent anyway, the article alone was 89% of a fresh
// demo's /api/notes: 162 KB of a 180 KB page of thirty notes.
test('/api/notes sends what a card shows, not the fields only the server reads', async () => {
  fresh()
  const n = save({ type: 'link', url: 'https://example.com/a', thumb: '/uploads/meta-a.jpg' })
  patchItem(u, n.id, {
    siteTitle: 'A page',
    siteText: 'What it is about',
    imageText: 'a photo of a page',
    imageSource: 'https://cdn.example.com/og.png',
  })
  setContent(u, n.id, 'page', 'x'.repeat(8000))
  const { res, sent } = mockRes()
  handleNotes(res, urlOf(''))
  const [card] = records(sent.json().notes)
  for (const k of ['article', 'thumbDescription', 'imageSource', 'fetchTries', 'labelledAt', 'rev'])
    assert.ok(!(k in card), `${k} is server-only`)
  assert.equal(card.siteTitle, 'A page')
  assert.equal(card.siteDesc, 'What it is about')
  assert.equal(card.thumb, '/uploads/meta-a.jpg')
})

test('exclude leaves out notes deleted on the board but still held for Undo', async () => {
  fresh()
  const ids = []
  for (let i = 0; i < 4; i++) ids.push(save({ type: 'link', content: `n${i}` }).id)
  const { res, sent } = mockRes()
  handleNotes(res, urlOf(`?offset=0&limit=10&exclude=${ids[1]},${ids[2]}`))
  const body = sent.json()
  assert.equal(body.total, 2, 'offsets must count what the board shows')
  assert.deepEqual(
    records(body.notes).map(n => n.id),
    [ids[3], ids[0]],
  )
})

test('sort=oldest turns the board round, ties included; anything unknown is newest first', async () => {
  fresh()
  const at = (d: number) => new Date(Date.UTC(2026, 0, d)).toISOString()
  save({ id: 'old', createdAt: at(1) })
  save({ id: 'tie-1', createdAt: at(2) })
  save({ id: 'tie-2', createdAt: at(2) })
  const ids = (sort: string) => {
    const { res, sent } = mockRes()
    handleNotes(res, urlOf(`?sort=${sort}`))
    return records(sent.json().notes).map(n => n.id)
  }
  assert.deepEqual(ids('newest'), ['tie-2', 'tie-1', 'old'])
  assert.deepEqual(ids('oldest'), ['old', 'tie-1', 'tie-2'])
  assert.deepEqual(ids('sideways'), ids('newest'))
})

test('a search narrows the page, the total and the counts, in the board’s order', async () => {
  fresh()
  const at = (d: number) => new Date(Date.UTC(2026, 0, d)).toISOString()
  save({ id: 'old', title: 'Makkah at night', type: 'video', createdAt: at(1) })
  save({ id: 'new', title: 'Night trains', createdAt: at(3) })
  save({ id: 'mid', title: 'A quiet night', createdAt: at(2) })
  save({ id: 'other', title: 'Elsewhere', createdAt: at(4) })
  const ask = (qs: string) => {
    const { res, sent } = mockRes()
    handleNotes(res, urlOf(qs))
    const body = sent.json()
    return [records(body.notes).map(n => n.id), body.total, record(record(body.facets).types)]
  }
  assert.deepEqual(ask('?q=night'), [['new', 'mid', 'old'], 3, { link: 2, video: 1 }])
  assert.deepEqual(ask('?q=night&sort=oldest&limit=1'), [['old'], 3, { link: 2, video: 1 }])
  assert.deepEqual(ask('?q=night&type=link&exclude=mid'), [['new'], 1, { link: 1, video: 1 }])
  assert.deepEqual(ask('?q=nowhere'), [[], 0, {}])
  assert.equal(ask('?q=%20')[1], 4, 'spaces alone are no search')
})

test('the search looks at typed text, titles, the site’s text, tags and the host', async () => {
  fresh()
  save({ id: 'typed', content: 'my shoe size' })
  save({ id: 'site', url: 'https://www.example.org/x', siteTitle: 'Harbour lights', siteText: 'At dusk' })
  save({ id: 'tagged', tags: ['ceramics', 'wheel throwing'] })
  for (const [q, id] of [
    ['SHOE', 'typed'],
    ['harbour', 'site'],
    ['dusk', 'site'],
    ['example.org', 'site'],
    ['wheel thr', 'tagged'],
  ]) {
    const { res, sent } = mockRes()
    handleNotes(res, urlOf(`?q=${encodeURIComponent(q)}`))
    assert.deepEqual(
      records(sent.json().notes).map(n => n.id),
      [id],
      q,
    )
  }
})

test('an edited note and edited tags are found at once', async () => {
  fresh()
  const { id } = save()
  const body = JSON.stringify({ mindNote: 'present for mum', tags: ['birthday'] })
  await handleUpdateNote(mockReq({ method: 'PATCH', body }), mockRes().res, id)
  assert.deepEqual([indexed('text:mum'), indexed('text:birthday')], [[id], [id]])
})

test('pendingTotal counts items, not jobs, and not what is held for Undo', async () => {
  fresh()
  const a = save({ pending: true })
  const b = save({ pending: true })
  queue(u, a.id, 'label', { priority: 1, reason: 'save' })
  const total = (qs: string) => {
    const { res, sent } = mockRes()
    handleNotes(res, urlOf(qs))
    return sent.json().pendingTotal
  }
  assert.equal(total(''), 2)
  assert.equal(total(`?exclude=${b.id}`), 1)
})
