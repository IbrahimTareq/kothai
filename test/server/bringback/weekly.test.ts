// "Worth another look": which three old saves a week brings back, why, and that
// they stay put until Monday.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { thisWeek, weekOf } from '../../../apps/server/bringback/weekly.ts'
import { restoreItem } from '../../../apps/server/bringback/trash.ts'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { markOpened } from '../../../apps/server/core/db/declutter.ts'
import { getItem, setContent } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { hideShown } from '../../../apps/server/core/db/shown.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import type { Saved } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

// Coming back from the trash asks which models are on. None is.
await initProvider({}, { load: () => provider() })

const DAY = 86_400_000
const NOW = new Date(2026, 11, 23, 12).getTime() // a Wednesday
const ago = (months: number) => {
  const d = new Date(NOW)
  d.setMonth(d.getMonth() - months)
  return d.toISOString()
}
const days = (n: number, from = NOW) => new Date(from - n * DAY).toISOString()
const DONE = { labelledAt: ago(1), fetchedAt: ago(1) }

const old = (tags: string[], more: Saved = {}): string => save({ ...DONE, tags, createdAt: ago(7), ...more }).id
const recent = (tags: string[], more: Saved = {}): string => save({ ...DONE, tags, createdAt: days(1), ...more }).id
const picks = (now = NOW) => thisWeek(u, now).picks
const ids = (now = NOW) => picks(now).map(p => p.item.id)
const set = (id: string, column: 'opened_at' | 'kept_at', at: string) =>
  db().prepare(`UPDATE items SET ${column} = ? WHERE id = ?`).run(at, id)
// An old save and a new one alike in two tags of their own.
const match = (name: string, more: Saved = {}) => {
  const id = old([`${name}-a`, `${name}-b`], more)
  return { id, because: recent([`${name}-a`, `${name}-b`]) }
}

// Thirty newer saves, alike in nothing: none of the 30 newest is ever picked, so
// a library of fewer has nothing to bring back.
function begin() {
  fresh()
  for (let i = 0; i < 30; i++) recent([`filler${i}`], { createdAt: days(4) })
}
beforeEach(begin)

test('an old save is picked for the recent one it shares two tags with', () => {
  const id = old(['umrah', 'makkah'])
  old(['umrah', 'tea'])
  const why = recent(['umrah', 'makkah'], { title: 'Umrah tips' })
  const [pick, ...rest] = picks()
  assert.deepEqual([pick.item.id, rest.length], [id, 0])
  assert.deepEqual(pick.because, { id: why, title: 'Umrah tips', createdAt: days(1) })
})

test('rare tags beat common ones', () => {
  for (let i = 0; i < 6; i++) recent(['video', `c${i}`], { createdAt: days(3) })
  for (let i = 0; i < 6; i++) recent(['tutorial', `d${i}`], { createdAt: days(3) })
  const common = old(['video', 'tutorial'])
  recent(['video', 'tutorial'])
  const rare = match('rare').id
  assert.deepEqual(ids(), [rare, common])
})

test('over six months comes first, and over one month only fills the places left', () => {
  const two = match('better', { createdAt: ago(2) }).id
  for (let i = 0; i < 8; i++) recent(['plain', 'dull', `x${i}`], { createdAt: days(3) })
  const seven = old(['plain', 'dull'])
  match('fresh', { createdAt: days(21) })
  assert.deepEqual(ids(), [seven, two])
})

test('with three from over six months, a newer one is not needed', () => {
  const two = match('newer', { createdAt: ago(2) }).id
  const three = ['p', 'q', 'r'].map(n => match(n).id)
  assert.deepEqual(ids().sort(), three.sort())
  assert.ok(!ids().includes(two))
})

test('opened lately is not picked', () => {
  const { id } = match('a')
  set(id, 'opened_at', days(14))
  assert.deepEqual(ids(), [])
  // Five months ago is too lately for the first places, and not for those left.
  set(id, 'opened_at', ago(5))
  const seven = match('b').id
  assert.deepEqual(ids(), [seven, id])
})

test('a note, a highlight, a space and being kept do not rule a save out', () => {
  for (const mark of [
    (id: string) => db().prepare("UPDATE items SET note = 'mine' WHERE id = ?").run(id),
    (id: string) => {
      setContent(u, id, 'article', 'Rivers carry silt.')
      addHighlight(u, id, 0, 6)
    },
    (id: string) => spaces.addItems(u, spaces.create(u, { name: 'S' }).id, [id]),
    (id: string) => set(id, 'kept_at', days(20)),
  ]) {
    begin()
    const { id } = match('a')
    mark(id)
    assert.deepEqual(ids(), [id], String(mark))
  }
})

test('no labelling yet, or in the trash, is never picked or given as a reason', () => {
  old(['a', 'b'], { labelledAt: null })
  recent(['a', 'b'])
  old(['c', 'd'])
  recent(['c', 'd'], { labelledAt: null })
  trashItem(u, match('e').id)
  trashItem(u, match('f').because)
  assert.deepEqual(ids(), [])
})

test('each pick has its own reason and the picks are unlike each other', () => {
  old(['a', 'b', 'x1'])
  old(['c', 'd', 'x2'])
  recent(['a', 'b', 'c', 'd'])
  assert.equal(ids().length, 1)
  begin()
  old(['a', 'b'])
  old(['a', 'b', 'c'])
  recent(['a', 'b', 'y1'])
  recent(['a', 'b', 'y2'])
  assert.equal(ids().length, 1)
})

test('one of the 30 newest is never picked', () => {
  fresh()
  for (let i = 0; i < 5; i++) old(['a', 'b'], { createdAt: ago(8) })
  assert.deepEqual(ids(), [])
})

test('fewer than three matches gives fewer', () => {
  for (let i = 0; i < 10; i++) old([`lone${i}`])
  const two = [match('a').id, match('b').id]
  assert.deepEqual(ids().sort(), two.sort())
})

test('the same three stay all week', () => {
  for (const n of ['a', 'b', 'c']) match(n)
  const first = ids()
  markOpened(u, first[1], NOW)
  match('better', { createdAt: ago(20) })
  const sunday = new Date(2026, 11, 27, 23, 59).getTime()
  assert.equal(first.length, 3)
  assert.deepEqual(ids(sunday), first)
})

test('free places fill later in the week', () => {
  const first = match('a').id
  assert.deepEqual(ids(), [first])
  match('b')
  match('c')
  const now = ids(NOW + DAY)
  assert.deepEqual([now[0], now.length], [first, 3])
})

test('a trashed pick leaves the row and is not replaced, and comes back to its place', () => {
  for (const n of ['a', 'b', 'c', 'd']) match(n)
  const three = ids()
  trashItem(u, three[1])
  assert.deepEqual(ids(), [three[0], three[2]])
  restoreItem(u, three[1])
  assert.deepEqual(ids(), three)
})

test('a trashed reason leaves the pick with no reason', () => {
  const { id, because } = match('a')
  ids()
  trashItem(u, because)
  assert.deepEqual(
    picks().map(p => [p.item.id, p.because]),
    [[id, null]],
  )
})

test('next Monday brings others, and nothing shown returns for a year', () => {
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) match(n)
  const first = ids()
  const second = ids(NOW + 7 * DAY)
  assert.equal(new Set([...first, ...second]).size, 6)
  assert.deepEqual(ids(NOW + 14 * DAY), [])
  // The reasons are no longer new by then, but still the newest there are.
  assert.ok(ids(NOW + 53 * 7 * DAY).some(id => first.includes(id)))
})

test('hidden for the week, and back on Monday', () => {
  for (const n of ['a', 'b', 'c', 'd']) match(n)
  ids()
  hideShown(u, weekOf(NOW))
  match('e')
  assert.deepEqual(ids(NOW + DAY), [])
  assert.ok(ids(NOW + 7 * DAY).length > 0)
})

test('a week starts on Monday by the clock on the wall, also when the clocks change', () => {
  const had = process.env.TZ
  process.env.TZ = 'Australia/Sydney'
  try {
    assert.equal(weekOf(new Date(2026, 9, 4, 23, 30).getTime()), '2026-09-28')
    assert.equal(weekOf(new Date(2026, 9, 5, 0, 30).getTime()), '2026-10-05')
  } finally {
    if (had === undefined) delete process.env.TZ
    else process.env.TZ = had
  }
})

test("another person's saves are neither picked nor a reason", () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', '9999')")
  const give = (id: string) => {
    db().prepare("UPDATE items SET user_id = 'other' WHERE id = ?").run(id)
    db().prepare("UPDATE item_tags SET user_id = 'other' WHERE item_id = ?").run(id)
  }
  give(match('a').id)
  give(match('b').because)
  assert.deepEqual(ids(), [])
})

test('opening a pick within seven days is noted once', () => {
  const a = match('a').id
  const b = match('b').id
  ids()
  const noted = (id: string) => db().prepare('SELECT opened_at FROM shown WHERE item_id = ?').get(id)?.opened_at
  const { rev } = getItem(u, a) ?? {}
  assert.equal(markOpened(u, a, NOW + DAY), true)
  assert.equal(noted(a), days(-1))
  markOpened(u, a, NOW + 2 * DAY)
  assert.equal(noted(a), days(-1))
  markOpened(u, b, NOW + 8 * DAY)
  assert.equal(noted(b), null)
  assert.equal(getItem(u, a)?.rev, rev)
})
