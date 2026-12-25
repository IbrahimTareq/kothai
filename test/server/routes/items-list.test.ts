// GET /items: the board a page at a time. Ids and dates are set by hand, because
// what matters is ties and changes made halfway through, and a clock makes neither.
import test from 'node:test'
import assert from 'node:assert/strict'
import { deleteItem, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { queue } from '../../../apps/server/core/db/jobs.ts'
import { newLibraryId } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { decodeCursor, encodeCursor } from '../../../apps/server/routes/cursor.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'

const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
const list = async (qs = '') => (await call('GET', `/api/v1/items${qs}`)).body
const ids = (body: Record<string, unknown>) => records(body.items).map(i => i.id)
const first = (body: Record<string, unknown>) => record(body.first)

function seed(n: number) {
  fresh()
  for (let i = 1; i <= n; i++) save({ id: `n${i}`, createdAt: at(i) })
}

// Every page from the top, with `between` run after each.
async function walk(qs: string, between: () => void = () => {}) {
  const seen: unknown[] = []
  let next: unknown = null
  do {
    const body = await list(`?${qs}${next ? `&cursor=${next}` : ''}`)
    seen.push(...ids(body))
    next = body.next
    between()
  } while (next)
  return seen
}

test('pages walk the library newest first, or oldest first, with no repeats', async () => {
  seed(5)
  assert.deepEqual(await walk('limit=2'), ['n5', 'n4', 'n3', 'n2', 'n1'])
  assert.deepEqual(await walk('limit=2&sort=oldest'), ['n1', 'n2', 'n3', 'n4', 'n5'])
  assert.deepEqual(await walk('limit=5&sort=sideways'), ['n5', 'n4', 'n3', 'n2', 'n1'])
})

// A bulk import stamps many items with one moment.
test('items of the same moment keep the order they were added in, across a page edge', async () => {
  fresh()
  for (const id of ['a', 'c', 'b', 'd']) save({ id, createdAt: at(1) })
  assert.deepEqual(await walk('limit=1'), ['d', 'b', 'c', 'a'])
  assert.deepEqual(await walk('limit=3&sort=oldest'), ['a', 'c', 'b', 'd'])
})

test('a save, an old import and a delete between two pages repeat nothing and skip nothing', async () => {
  seed(6)
  let done = false
  const seen = await walk('limit=2', () => {
    if (done) return
    done = true
    save({ id: 'saved', createdAt: at(99) })
    save({ id: 'imported', createdAt: at(3) }) // belongs further down
    deleteItem(u, 'n5') // the item the next page starts after
  })
  assert.deepEqual(seen, ['n6', 'n5', 'n4', 'imported', 'n3', 'n2', 'n1'])
})

test('the first page alone carries the total, the counts and where changes start', async () => {
  fresh()
  for (let i = 0; i < 4; i++) save()
  save({ type: 'video', url: 'https://www.instagram.com/reel/Z/', pending: true })
  const body = await list('?limit=3')
  assert.equal(first(body).total, 5)
  assert.equal(first(body).pending, 1)
  assert.deepEqual(first(body).facets, { types: { link: 4, video: 1 }, sources: { web: 4, reels: 1 } })
  const rest = await list(`?limit=3&cursor=${body.next}`)
  assert.equal('first' in rest, false)
  save({ id: 'later' })
  assert.deepEqual(ids((await call('GET', `/api/v1/changes?since=${first(body).since}`)).body), ['later'])
})

test('filters and a search hold across pages, and the counts ignore the chips', async () => {
  fresh()
  save({ id: 'old', title: 'Makkah at night', type: 'video', createdAt: at(1) })
  save({ id: 'new', title: 'Night trains', createdAt: at(3) })
  save({ id: 'mid', title: 'A quiet night', createdAt: at(2) })
  save({ id: 'other', title: 'Elsewhere', createdAt: at(4) })
  assert.deepEqual(await walk('q=night&limit=1'), ['new', 'mid', 'old'])
  assert.deepEqual(await walk('q=night&limit=1&sort=oldest'), ['old', 'mid', 'new'])
  const links = await list('?q=night&type=link')
  assert.deepEqual([ids(links), first(links).total], [['new', 'mid'], 2])
  assert.deepEqual(record(first(links).facets).types, { link: 2, video: 1 })
  assert.equal(first(await list('?q=nowhere')).total, 0)
  assert.equal(first(await list('?q=%20')).total, 4, 'spaces alone are no search')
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
  ])
    assert.deepEqual(ids(await list(`?q=${encodeURIComponent(q)}`)), [id], q)
})

test('a space lists its own items, and one that is gone is a 404, not an empty page', async () => {
  seed(4)
  const s = spaces.create(u, { name: 'S' })
  spaces.addItems(u, s.id, ['n1', 'n3'])
  const body = await list(`?space=${s.id}`)
  assert.deepEqual([ids(body), first(body).total], [['n3', 'n1'], 2])
  const gone = await call('GET', '/api/v1/items?space=nope')
  assert.deepEqual([gone.status, gone.body.code], [404, 'not_found'])
})

// Deleted on the board and waiting out its Undo (apps/web/app/useItemWrites.tsx),
// but still in the library: counted, the board promised one card too many.
test('exclude leaves out what is held for Undo, from the page and every count', async () => {
  seed(3)
  save({ id: 'held', createdAt: at(9), pending: true })
  const body = await list('?exclude=held,n2')
  assert.deepEqual(ids(body), ['n3', 'n1'])
  assert.deepEqual([first(body).total, first(body).pending], [2, 0])
})

test('pending counts items, not their jobs', async () => {
  fresh()
  const a = save({ pending: true })
  queue(u, a.id, 'label', { priority: 1, reason: 'save' })
  assert.equal(first(await list()).pending, 1)
})

test('a page holds 120 unless asked, and never more than 500', async () => {
  seed(501)
  assert.equal(ids(await list()).length, 120)
  assert.equal(ids(await list('?limit=9999')).length, 500)
  assert.equal(ids(await list('?limit=0')).length, 120)
  assert.equal(ids(await list('?limit=-5')).length, 1)
})

test('a cursor that is not one, or is from a library since replaced, is refused', async () => {
  seed(3)
  const { next } = await list('?limit=1')
  for (const cursor of ['%25%25', Buffer.from('7').toString('base64url'), encodeCursor({ createdAt: {}, seq: 'x' })]) {
    const r = await call('GET', `/api/v1/items?cursor=${cursor}`)
    assert.deepEqual([r.status, r.body.code], [400, 'bad_cursor'])
  }
  newLibraryId() // as a restore and a wipe do
  assert.equal((await call('GET', `/api/v1/items?cursor=${next}`)).body.code, 'bad_cursor')
})

test('decodeCursor never throws', () => {
  assert.deepEqual(decodeCursor(encodeCursor({ a: 1 })), { a: 1 })
  const raw = (s: string) => Buffer.from(s).toString('base64url')
  for (const s of ['', '%%%', 'not json', raw('7'), raw('null'), raw('[1]')]) assert.equal(decodeCursor(s), null)
})

// The grid never reads an item's article (up to 8,000 characters) or its
// bookkeeping. Sent anyway, the article alone was 89% of a page.
test('a listed item is exactly what a card shows', async () => {
  fresh()
  const { id } = save({ url: 'https://example.com/a', thumb: 'meta-a.jpg', slides: ['s.jpg'], note: 'mine' })
  patchItem(u, id, { siteTitle: 'A page', siteText: 'About it', imageText: 'a photo', fetchedAt: at(1) })
  setContent(u, id, 'page', 'x'.repeat(8000))
  const [item] = records((await list()).items)
  assert.deepEqual(Object.keys(item).sort(), [
    'account',
    'category',
    'createdAt',
    'fetched',
    'file',
    'found',
    'id',
    'note',
    'pending',
    'siteName',
    'siteText',
    'siteTitle',
    'slides',
    'summary',
    'tags',
    'thumb',
    'thumbRatio',
    'title',
    'type',
    'url',
  ])
  assert.deepEqual([item.note, item.siteText, item.fetched], ['mine', 'About it', true])
  assert.match(String(item.thumb), /^\/api\/v1\/files\/[\w-]+$/)
})
