// Highlights over the API: marking a passage, taking the mark off, and what the
// item says of both.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createKey } from '../../../apps/server/accounts/index.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { setContent } from '../../../apps/server/core/db/items.ts'
import type { ContentSource } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'

const TEXT = 'Rivers carry silt to the sea. Deltas grow where the current slows.'

function read(source: ContentSource = 'article'): string {
  library.fresh()
  const { id } = library.save()
  setContent(library.u, id, source, TEXT)
  return id
}

const add = (id: string, start: number, end: number, headers?: Record<string, string>) =>
  call('POST', `/api/v1/items/${id}/highlights`, { start, end }, headers)

const quotes = (body: Record<string, unknown>) => records(record(body.item).highlights).map(h => h.quote)

// The passages search reads that are a highlight's own.
const searched = (id: string) =>
  db()
    .prepare("SELECT text FROM passages WHERE item_id = ? AND kind = 'highlight'")
    .all(id)
    .map(r => r.text)

test('a highlight is added and the item comes back with it', async () => {
  const id = read()
  const r = await add(id, 0, 6)
  assert.equal(r.status, 200)
  const [h, ...rest] = records(record(r.body.item).highlights)
  assert.deepEqual([h.quote, h.start, h.end, h.page, rest.length], ['Rivers', 0, 6, null, 0])
  assert.deepEqual(searched(id), ['Rivers'])
  // The new passage still needs its meaning read, as an edited note does.
  assert.deepEqual(
    library.jobs().map(j => [j.kind, j.reason]),
    [['index', 'tag-edit']],
  )
})

test('an overlapping highlight merges with the ones it touches', async () => {
  const id = read()
  await add(id, 0, 12)
  await add(id, 13, 17)
  const r = await add(id, 7, 15)
  assert.deepEqual(quotes(r.body), ['Rivers carry silt'])
  assert.deepEqual(searched(id), ['Rivers carry silt'])
})

test('a highlight on a reel is refused as not_readable', async () => {
  const id = read('captions')
  const r = await add(id, 0, 6)
  assert.deepEqual([r.status, r.body.code], [400, 'not_readable'])
})

test('a transcript can be highlighted, as an article can', async () => {
  const id = read('transcript')
  const r = await add(id, 0, 6)
  assert.deepEqual(quotes(r.body), ['Rivers'])
})

test('a bad range is refused', async () => {
  const id = read()
  for (const [start, end] of [
    [6, 6],
    [0, TEXT.length + 1],
  ]) {
    const r = await add(id, start, end)
    assert.deepEqual([r.status, r.body.code], [400, 'bad_range'], `${start}-${end}`)
  }
  const half = await add(id, 0.5, 6)
  assert.deepEqual([half.status, half.body.code], [400, 'invalid_input'])
  assert.deepEqual(library.jobs(), [])
})

test('a highlight past the five hundredth is refused', async () => {
  library.fresh()
  const { id } = library.save()
  setContent(library.u, id, 'article', 'a'.repeat(1002))
  for (let i = 0; i < 500; i++) addHighlight(library.u, id, i * 2, i * 2 + 1)
  const r = await add(id, 1000, 1001)
  assert.deepEqual([r.status, r.body.code], [400, 'too_many_highlights'])
})

test('removing a highlight drops it from search', async () => {
  const id = read()
  const [h] = records(record((await add(id, 0, 6)).body.item).highlights)
  const r = await call('DELETE', `/api/v1/items/${id}/highlights/${h.id}`)
  assert.equal(r.status, 200)
  assert.deepEqual(quotes(r.body), [])
  assert.deepEqual(searched(id), [])
})

test('an item or a highlight that is not there is a 404', async () => {
  const id = read()
  for (const r of [
    await add('nobody', 0, 6),
    await call('DELETE', `/api/v1/items/nobody/highlights/x`),
    await call('DELETE', `/api/v1/items/${id}/highlights/x`),
  ])
    assert.deepEqual([r.status, r.body.code], [404, 'not_found'])
  assert.deepEqual(library.jobs(), [])
})

test('a save-only key cannot add highlights', async () => {
  const id = read()
  const { token } = createKey(library.u, 'Shortcut', 'save')
  const r = await add(id, 0, 6, { authorization: `Bearer ${token}` })
  assert.deepEqual([r.status, r.body.code], [401, 'auth_required'])
  assert.deepEqual(searched(id), [])
})

test('the item carries its key points as a list', async () => {
  const id = read()
  const points = async () => record((await call('GET', `/api/v1/items/${id}`)).body.item).points
  assert.deepEqual(await points(), [])
  db().prepare('UPDATE items SET points = ? WHERE id = ?').run('Rivers carry silt\nDeltas grow', id)
  assert.deepEqual(await points(), ['Rivers carry silt', 'Deltas grow'])
})

// Why a citation carries its passage's words, not only its id (Cited.tsx):
// the id of a removed highlight, the newest passage, goes to the next one made,
// for other words (008_reading.sql has no AUTOINCREMENT).
test("a removed highlight's passage id comes back for the next one's words", async () => {
  const id = read()
  await add(id, 0, 6)
  const newest = records(record((await add(id, 30, 36)).body.item).highlights).find(h => h.quote === 'Deltas')
  const idOf = async (words: string) => {
    const r = await call('GET', `/api/v1/items/${id}?passages=1`)
    return records(record(r.body.item).passages).find(p => p.kind === 'highlight' && p.text === words)?.id
  }
  const cited = await idOf('Deltas')
  await call('DELETE', `/api/v1/items/${id}/highlights/${newest?.id}`)
  await add(id, 13, 17)
  assert.equal(await idOf('silt'), cited)
})
