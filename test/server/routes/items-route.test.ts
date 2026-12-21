// One item: saving it, reading it, changing it, deleting it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countItems, getItem } from '../../../apps/server/core/db/items.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import { fresh, indexed, jobs, save, u } from '../../helpers/library.ts'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { provider } from '../../helpers/providers.ts'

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
  assert.equal(getItem(u, String(item.id))?.note, 'read this on the train')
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
  assert.equal(countItems(u), 0)
})

test('a note is cut at 4000 characters, saved or edited', async () => {
  fresh()
  const long = 'x'.repeat(5000)
  const { id } = record((await post({ url: 'https://example.com/b', note: long })).body.item)
  assert.equal(getItem(u, String(id))?.note.length, 4000)
  await call('PATCH', `/api/v1/items/${id}`, { note: long })
  assert.equal(getItem(u, String(id))?.note.length, 4000)
})

test('a note card’s text is cut at 100,000 characters when edited', async () => {
  fresh()
  const { id } = save({ type: 'note', url: null })
  await call('PATCH', `/api/v1/items/${id}`, { note: 'x'.repeat(100_001) })
  assert.equal(getItem(u, id)?.note.length, 100_000)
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
  assert.equal(countItems(u), 0)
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
