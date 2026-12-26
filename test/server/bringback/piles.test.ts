// Piles of old saves: which saves are old, how they are dealt, and what
// deciding a pile and undoing it do.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { decide, nextPile, undo } from '../../../apps/server/bringback/piles.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { oldItems } from '../../../apps/server/core/db/declutter.ts'
import { getItem, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { passagesOf } from '../../../apps/server/core/db/passages.ts'
import { currentRev, db } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { listTrash, trashItem } from '../../../apps/server/core/db/trash.ts'
import { removeItem } from '../../../apps/server/core/remove-item.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import type { Saved } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

// Undo asks which models are on. None is.
await initProvider({}, { load: () => provider() })

beforeEach(() => fresh())

const NOW = Date.parse('2026-12-24T12:00:00.000Z')
// The same day and time, this many months before.
const ago = (months: number) => {
  const d = new Date(NOW)
  d.setUTCMonth(d.getUTCMonth() - months)
  return d.toISOString()
}
const AT = ago(20)
// Nothing left for a model or a fetch to do.
const DONE = { fetchedAt: AT, extractedAt: AT, labelledAt: AT, pointedAt: AT }

const old = (more: Saved = {}): string => save({ ...DONE, category: 'Food', createdAt: ago(7), ...more }).id
const many = (n: number, category: string) => Array.from({ length: n }, () => old({ category }))
const set = (id: string, column: 'opened_at' | 'kept_at', at: string) =>
  db().prepare(`UPDATE items SET ${column} = ? WHERE id = ?`).run(at, id)
const row = (id: string) => db().prepare('SELECT * FROM items WHERE id = ?').get(id)
const offered = (now = NOW) => oldItems(u, now).map(i => i.id)
const deal = (opts: { after?: string | null; random?: () => number } = {}) =>
  nextPile(u, { now: NOW, random: () => 0, ...opts })
const topics = (pile: ReturnType<typeof deal>) => pile && [pile.topic, pile.total, pile.items.length]

test('a save is old once it was saved over 6 months ago', () => {
  const id = old()
  old({ createdAt: ago(5) })
  assert.deepEqual(offered(), [id])
})

test('exactly 6 months is not yet old, and a millisecond more is', () => {
  const id = old({ createdAt: ago(6) })
  assert.deepEqual([offered(), offered(NOW + 1)], [[], [id]])
})

// Six months before 31 August is a 31 February.
test('months back stop at the end of a shorter month', () => {
  const before = old({ createdAt: '2026-02-28T11:59:59.999Z' })
  old({ createdAt: '2026-03-01T00:00:00.000Z' })
  assert.deepEqual(offered(Date.parse('2026-08-31T12:00:00.000Z')), [before])
})

test('one opened in the last 6 months is not offered', () => {
  const [recent, longAgo] = [old(), old()]
  set(recent, 'opened_at', ago(5))
  set(longAgo, 'opened_at', ago(7))
  assert.deepEqual(offered(), [longAgo])
})

test('one kept in the last year is not offered, and comes round again after it', () => {
  const [recent, longAgo] = [old(), old()]
  set(recent, 'kept_at', ago(11))
  set(longAgo, 'kept_at', ago(13))
  assert.deepEqual(offered(), [longAgo])
})

test('one with a highlight is not offered', () => {
  const [marked, plain] = [old(), old()]
  for (const id of [marked, plain]) setContent(u, id, 'article', 'Brown the butter.')
  assert.ok(typeof addHighlight(u, marked, 0, 5) === 'object')
  assert.deepEqual(offered(), [plain])
})

test('one with a note is not offered', () => {
  const plain = old()
  old({ note: 'for mum' })
  assert.deepEqual(offered(), [plain])
})

test('a typed note is not offered, even emptied of its text', () => {
  const plain = old()
  old({ type: 'note', url: null, note: 'Call the plumber' })
  old({ type: 'note', url: null, note: '' })
  assert.deepEqual(offered(), [plain])
})

// Moved from 1.4 it is a link with no address, and its words are its content.
test('a note typed in 1.4 is not offered', () => {
  const plain = old()
  old({ url: null, content: 'Call the plumber' })
  assert.deepEqual(offered(), [plain])
})

test('one in a space filled by hand is not offered', () => {
  const [filed, takenOut, orphan] = [old(), old(), old()]
  const s = spaces.create(u, { name: 'Trips' })
  spaces.addItems(u, s.id, [filed, takenOut])
  spaces.removeItem(u, s.id, takenOut)
  const gone = spaces.create(u, { name: 'Gone' })
  spaces.addItems(u, gone.id, [orphan])
  spaces.remove(u, gone.id)
  assert.deepEqual(offered(), [takenOut, orphan])
})

test('one only in a space with a tag rule is offered', () => {
  const id = old({ tags: ['food'] })
  const s = spaces.create(u, { name: 'Food', tags: ['food'] })
  assert.deepEqual(spaces.get(u, s.id)?.itemIds, [id])
  assert.deepEqual(offered(), [id])
})

// "Sort my saves" put nearly everything in a space, and left nothing to declutter.
test('one only in a space Kothai adds to is offered', () => {
  const id = old()
  spaces.addItems(u, spaces.create(u, { name: 'Food', auto: true }).id, [id])
  assert.deepEqual(offered(), [id])
})

test('one in the trash is not offered', () => {
  const [binned, live] = [old(), old()]
  trashItem(u, binned)
  assert.deepEqual(offered(), [live])
})

test('a pile is the 20 oldest of one topic, and says how many there are', () => {
  const ids = Array.from({ length: 25 }, (_, i) => old({ createdAt: ago(7 + i) }))
  const pile = deal()
  assert.deepEqual(topics(pile), ['Food', 25, 20])
  assert.deepEqual(
    pile?.items.map(i => i.id),
    ids.toReversed().slice(0, 20),
  )
})

test('topics with fewer than 8 are pooled', () => {
  many(7, 'Cars')
  many(3, 'Music')
  assert.deepEqual(topics(deal()), [null, 10, 10])
  old({ category: 'Cars' })
  assert.deepEqual(topics(deal()), ['Cars', 8, 8])
  assert.deepEqual(topics(deal({ after: 'Cars' })), [null, 3, 3])
})

test('a single old save is offered', () => {
  old()
  assert.deepEqual(topics(deal()), [null, 1, 1])
})

test('saves with no category go in the pool, however many there are', () => {
  many(9, 'General')
  many(9, '')
  assert.deepEqual(topics(deal()), [null, 18, 18])
})

test('the bigger topic comes up more often, and never the last one while there is another', () => {
  const [, b] = [many(30, 'A'), many(10, 'B')]
  const drawn = (random: number, after?: string) => deal({ random: () => random, after })?.topic
  assert.deepEqual([drawn(0.74), drawn(0.76)], ['A', 'B'])
  assert.deepEqual([drawn(0, 'A'), drawn(0.99, 'B')], ['B', 'A'])
  assert.equal(drawn(0, 'a topic that has gone'), 'A')
  for (const id of b) trashItem(u, id)
  assert.equal(drawn(0, 'A'), 'A')
})

test('the pool is not dealt twice running while there is another topic', () => {
  many(7, 'A')
  many(8, 'B')
  const last = () => 0.99
  assert.deepEqual([deal({ random: last })?.topic, deal({ random: last, after: null })?.topic], [null, 'B'])
})

test('nothing old gives null', () => {
  save()
  assert.equal(deal(), null)
})

test('deciding keeps and lets go of exactly what was asked', () => {
  const [keep, go, both, untouched] = [old(), old(), old(), old()]
  const before = getItem(u, keep)
  assert.deepEqual(decide(u, { keep: [keep, both], letGo: [go, both] }, NOW), { kept: [keep, both], letGo: [go] })
  assert.deepEqual(
    listTrash(u).map(i => i.id),
    [go],
  )
  assert.equal(row(keep)?.kept_at, new Date(NOW).toISOString())
  assert.deepEqual(getItem(u, keep), before, 'keeping changes neither rev nor updatedAt')
  assert.deepEqual(offered(), [untouched])
})

test('one that gained a note since is not let go', () => {
  const [noted, opened] = [old(), old()]
  patchItem(u, noted, { note: 'worth it' })
  set(opened, 'opened_at', new Date(NOW).toISOString())
  assert.deepEqual(decide(u, { keep: [], letGo: [noted, opened] }, NOW), { kept: [], letGo: [opened] })
  assert.ok(getItem(u, noted))
})

// The first answer was lost and the person pressed again: told that nothing was
// let go, the page had nothing to send for Undo, and the pile stayed in the trash.
test('deciding twice changes nothing the second time, and its answer still undoes all of it', () => {
  const [keep, a, b] = [old(), old(), old()]
  const req = { keep: [keep], letGo: [a, b] }
  const first = decide(u, req, NOW)
  assert.deepEqual(first, { kept: [keep], letGo: [a, b] })
  const library = () => [currentRev(), ...[keep, a, b].map(row)]
  const before = library()
  const second = decide(u, req, NOW)
  assert.deepEqual(second, first)
  assert.deepEqual(library(), before)
  undo(u, { keep: second.kept, letGo: second.letGo })
  assert.deepEqual(offered(), [keep, a, b])
})

test('one marked to keep only the second time comes back from the trash, kept', () => {
  const [a, b, both] = [old(), old(), old()]
  decide(u, { keep: [], letGo: [a, b, both] }, NOW)
  assert.deepEqual(decide(u, { keep: [a, both], letGo: [b, both] }, NOW), { kept: [a, both], letGo: [b] })
  assert.ok(getItem(u, a) && getItem(u, both))
  assert.ok(row(a)?.kept_at && row(both)?.kept_at)
  assert.deepEqual(offered(), [])
})

test('one wiped since is in neither answer', async () => {
  const [a, b] = [old(), old()]
  decide(u, { keep: [], letGo: [a, b] }, NOW)
  for (const id of [a, b]) await removeItem(u, id)
  assert.deepEqual(decide(u, { keep: [a], letGo: [b] }, NOW), { kept: [], letGo: [] })
})

test('an id sent more than once is answered once', () => {
  const [keep, go] = [old(), old()]
  assert.deepEqual(decide(u, { keep: [keep, keep], letGo: [go, go] }, NOW), { kept: [keep], letGo: [go] })
})

test('a decision that fails half way changes nothing', () => {
  const [keep, a, b] = [old(), old(), old()]
  const library = () => [currentRev(), ...[keep, a, b].map(row)]
  const before = library()
  db().exec(`CREATE TRIGGER fails BEFORE UPDATE OF trashed ON items WHEN old.id = '${b}'
    BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`)
  assert.throws(() => decide(u, { keep: [keep], letGo: [a, b] }, NOW), /disk trouble/)
  assert.deepEqual(library(), before)
})

test('undo puts back all of it', () => {
  const keep = old({ title: 'Kept' })
  const go = old({ title: 'Soup', tags: ['food'], thumb: 'soup.png', content: 'Simmer.', url: 'https://example.com/s' })
  const keptOnce = old()
  // The text above is newer than its key points: say those are done again.
  db().prepare('UPDATE items SET pointed_at = ? WHERE id = ?').run(AT, go)
  set(keptOnce, 'kept_at', ago(13))
  const s = spaces.create(u, { name: 'Food', tags: ['food'] })
  const ids = [keep, go, keptOnce]
  // The changes feed moves and passages are numbered again.
  const look = () =>
    ids.map(id => {
      const item = getItem(u, id)
      assert.ok(item, `item ${id} is gone`)
      const { rev, ...rest } = item
      return { ...rest, passages: passagesOf(u, id).map(({ id: _, ...p }) => p) }
    })
  const before = look()
  const req = { keep: [keep], letGo: [go, keptOnce] }
  assert.deepEqual(decide(u, req, NOW), { kept: [keep], letGo: [go, keptOnce] })
  undo(u, req)
  assert.deepEqual(look(), before)
  assert.deepEqual(
    ids.map(id => row(id)?.kept_at),
    [null, null, ago(13)],
  )
  assert.deepEqual(spaces.get(u, s.id)?.itemIds, [go])
  assert.deepEqual(offered(), ids)
})

test('undoing a decision that never arrived changes nothing', () => {
  const [keep, go] = [old(), old()]
  const before = [row(keep), row(go)]
  undo(u, { keep: [keep], letGo: [go] })
  assert.deepEqual([row(keep), row(go)], before)
})

test('undo passes over one that has been wiped, and puts back the rest', async () => {
  const [wiped, go] = [old(), old()]
  const req = { keep: [], letGo: [wiped, go] }
  assert.equal(decide(u, req, NOW).letGo.length, 2)
  await removeItem(u, wiped)
  undo(u, req)
  assert.deepEqual(offered(), [go])
})

test("another user's ids are ignored", () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', '9999')")
  const [a, b, binned] = [old(), old(), old()]
  decide(u, { keep: [a], letGo: [binned] }, NOW)
  assert.equal(nextPile('other', { now: NOW }), null)
  assert.deepEqual(decide('other', { keep: [a], letGo: [b] }, NOW), { kept: [], letGo: [] })
  assert.deepEqual(decide('other', { keep: [binned], letGo: [] }, NOW), { kept: [], letGo: [] })
  assert.deepEqual(decide('other', { keep: [], letGo: [binned] }, NOW), { kept: [], letGo: [] })
  undo('other', { keep: [a], letGo: [binned] })
  assert.ok(row(a)?.kept_at && getItem(u, b))
  assert.deepEqual(
    listTrash(u).map(i => i.id),
    [binned],
  )
})
