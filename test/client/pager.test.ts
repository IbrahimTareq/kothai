import test from 'node:test'
import assert from 'node:assert/strict'
import { ItemPager, PAGE, isPlaceholder } from '../../apps/web/data/pager.ts'
import type { UIItem } from '../../apps/web/types.ts'

const item = (id: string, o: Partial<UIItem> = {}): UIItem => ({
  id,
  ts: 0,
  type: 'link',
  tags: [],
  pending: false,
  ...o,
})
const counts = (total: number, o: { pending?: number; types?: Record<string, number> } = {}) => ({
  total,
  facets: { types: o.types ?? {}, sources: {} },
  pending: o.pending ?? 0,
  since: 's',
})
// The first page of a list of `total`, holding these items.
const first = (items: UIItem[], total = items.length, o: Parameters<typeof counts>[1] = {}) => ({
  items,
  next: total > items.length ? 'c' : null,
  first: counts(total, o),
})
const run = (n: number, from = 0) => Array.from({ length: n }, (_, i) => item(`n${from + i}`, { ts: 1e6 - from - i }))
const ids = (p: ItemPager) => p.slots().flatMap(s => (isPlaceholder(s) ? [] : [s.id]))
const loaded = (items: UIItem[], total?: number) => {
  const p = new ItemPager()
  p.applyPage(first(items, total))
  return p
}

test('slots cover the total; what is not loaded yet is a placeholder, the same one each time', () => {
  const p = loaded(run(3), 10)
  assert.equal(p.slots().length, 10)
  assert.equal(p.slots()[0].id, 'n0')
  assert.ok(isPlaceholder(p.slots()[5]))
  const before = p.slots()
  assert.equal(p.slots(), before, 'nothing changed')
  p.patchLocal('n0', { tags: ['x'] })
  assert.equal(p.slots()[5], before[5])
})

// ---- what to ask for next ------------------------------------------------

test('a page is asked for once what is wanted passes what is loaded, one at a time', () => {
  const p = loaded(run(PAGE), PAGE * 3)
  assert.equal(p.need(PAGE - 1), null)
  assert.deepEqual(p.need(PAGE + 5), { cursor: 'c', limit: PAGE })
  p.loading = true
  assert.equal(p.need(PAGE + 5), null, 'one is on its way')
  p.applyPage({ items: run(PAGE, PAGE), next: null })
  assert.equal(p.need(PAGE * 9), null, 'there is no more')
})

// The scrollbar dragged to the far end. Small pages would take 83 requests.
test('a long jump is loaded in the largest pages there are', () => {
  const p = loaded(run(PAGE), 10_000)
  let requests = 0
  for (let ask = p.need(9_999); ask; ask = p.need(9_999)) {
    requests++
    const from = ids(p).length
    const items = run(Math.min(ask.limit, 10_000 - from), from)
    p.applyPage({ items, next: from + items.length < 10_000 ? 'c' : null })
  }
  assert.equal(requests, 20)
  assert.equal(ids(p).length, 10_000)
})

test('the last page settles the total, whatever the count said', () => {
  const p = loaded(run(2), 9)
  p.applyPage({ items: run(1, 2), next: null })
  assert.equal(p.total, 3)
  assert.equal(p.slots().length, 3, 'no card that never loads')
  p.applyCounts(counts(4), p.requestCounts())
  assert.equal(p.slots().length, 3, 'nor one the next count brings')
})

// ---- the person's own changes ---------------------------------------------

test('a save goes to the front, and edits and deletes keep the rest in place', () => {
  const p = loaded(run(3))
  p.insertLocal(item('new', { ts: 2e6 }))
  assert.deepEqual([ids(p), p.total], [['new', 'n0', 'n1', 'n2'], 4])
  p.removeLocal('n1')
  assert.deepEqual([ids(p), p.total], [['new', 'n0', 'n2'], 3])
  p.patchLocal('n2', { tags: ['x'] })
  assert.deepEqual((p.slots()[2] as UIItem).tags, ['x'])
})

test('a save that a poll has already brought is not shown twice', () => {
  const p = loaded([item('a', { ts: 1 })])
  p.applyDelta({ items: [item('new', { ts: 9 })], deleted: [], pending: 0 }, {})
  p.insertLocal(item('new', { ts: 9, pending: true }))
  assert.deepEqual([ids(p), p.total], [['new', 'a'], 2])
})

// A count already without a deleted item, then the change saying so: subtracted
// twice, the total was what was loaded while a page was still to come. A canvas
// opened on that deletes the cards it thinks have left.
test('complete means there are no more pages, not that no placeholder is left', () => {
  const p = loaded(run(3), 4)
  p.applyCounts(counts(3), p.requestCounts())
  p.applyDelta({ items: [], deleted: ['n1'], pending: 0 }, {})
  assert.equal(p.slots().some(isPlaceholder), false)
  assert.equal(p.complete, false)
  p.applyPage({ items: run(1, 3), next: null })
  assert.equal(p.complete, true)
  p.beginQuery()
  assert.equal(p.complete, false)
})

test('oldest first, a save goes to the end: shown if the end is loaded, counted if not', () => {
  const up = [item('a', { ts: 1 }), item('b', { ts: 2 })]
  const whole = loaded(up)
  whole.insertLocal(item('new', { ts: 9 }), true)
  assert.deepEqual(ids(whole), ['a', 'b', 'new'])
  const part = loaded(up, 5)
  part.insertLocal(item('new', { ts: 9 }), true)
  assert.deepEqual([ids(part), part.total], [['a', 'b'], 6])
})

test('restoreLocal puts an undone delete back in its slot', () => {
  const p = loaded(run(3))
  const n1 = p.slots()[1] as UIItem
  p.removeLocal('n1')
  assert.deepEqual(p.excluded(), ['n1'])
  p.restoreLocal(n1)
  assert.deepEqual([ids(p), p.total, p.excluded()], [['n0', 'n1', 'n2'], 3, []])
})

// Deleted from its own page, /item/<id>, before the board had loaded that far.
// Its Undo left it out of the board until a reload.
test('an undone delete of an item not loaded yet comes with its page', () => {
  const p = loaded(run(2), 4)
  p.removeLocal('n3')
  p.restoreLocal(item('n3'))
  assert.equal(p.total, 4)
  p.applyPage({ items: run(2, 2), next: null })
  assert.deepEqual(ids(p), ['n0', 'n1', 'n2', 'n3'])
})

test('a page that was on its way when an item was deleted does not bring it back', () => {
  const p = loaded(run(2), 4)
  p.removeLocal('n2')
  p.applyPage({ items: run(2, 2), next: null })
  assert.deepEqual([ids(p), p.total], [['n0', 'n1', 'n3'], 3])
})

test('an item also deleted elsewhere meanwhile stays deleted after an Undo', () => {
  const p = loaded(run(3))
  const n1 = p.slots()[1] as UIItem
  p.removeLocal('n1')
  p.applyDelta({ items: [], deleted: ['n1'], pending: 0 }, {})
  p.restoreLocal(n1)
  assert.deepEqual(ids(p), ['n0', 'n2'])
})

// Deleted, restored from the Trash page, and still missing on the board: its
// pages were asked for without it, and what they gave of it was refused.
test('once a delete has landed, only what is asked for after that brings the item back', () => {
  const n1 = run(3)[1]
  const answers = {
    page: (p: ItemPager, req: number) => p.applyPage({ items: [n1], next: 'c' }, undefined, req),
    change: (p: ItemPager, req: number) => p.applyDelta({ items: [n1], deleted: [], pending: 0 }, {}, 0, req),
  }
  for (const [which, land] of Object.entries(answers)) {
    const p = loaded(run(3), 5)
    p.removeLocal('n1')
    const older = p.requestCounts()
    assert.deepEqual([p.total, p.excluded()], [4, ['n1']])
    p.deleteLanded('n1')
    assert.deepEqual([p.total, p.excluded()], [4, []])
    land(p, older)
    assert.deepEqual([ids(p), p.total], [['n0', 'n2'], 4], `an older ${which}`)
    land(p, p.requestCounts())
    assert.ok(ids(p).includes('n1'), `a later ${which}`)
  }
})

test('an answer older than a delete made elsewhere does not bring the item back', () => {
  const p = loaded(run(3), 5)
  const older = p.requestCounts()
  p.applyDelta({ items: [], deleted: ['n1'], pending: 0 }, {})
  p.applyDelta({ items: [run(3)[1]], deleted: [], pending: 0 }, {}, 0, older)
  p.applyPage({ items: [run(3)[1]], next: 'c' }, undefined, older)
  assert.deepEqual([ids(p), p.total], [['n0', 'n2'], 4])
})

// Every id ever deleted used to go along with every page asked for.
test('only deletes still held for Undo are sent to be left out', () => {
  const p = loaded(run(3))
  p.removeLocal('n1')
  p.applyDelta({ items: [], deleted: ['n1', 'n2'], pending: 0 }, {})
  assert.deepEqual([ids(p), p.excluded()], [['n0'], []])
})

// A link deleted, its Undo lapsed, then saved again: the server takes the same
// card out of the trash. It was counted and never shown.
test('a deleted link saved again is back once, whether a poll brings it before, after or not at all', () => {
  const again = item('n2', { ts: 2e6 }) // dated by its second save
  const poll = (p: ItemPager) => p.applyDelta({ items: [again], deleted: [], pending: 0 }, {})
  for (const heard of [false, true])
    for (const order of ['alone', 'before', 'after']) {
      const p = loaded(run(3), 5)
      p.removeLocal('n2')
      if (heard) p.applyDelta({ items: [], deleted: ['n2'], pending: 0 }, {})
      if (order === 'before') {
        poll(p)
        p.applyCounts(counts(heard ? 5 : 4), p.requestCounts()) // as it follows every change
      }
      p.insertLocal(again)
      if (order === 'after') poll(p)
      const which = `${order}, delete ${heard ? 'heard' : 'not heard'}`
      assert.deepEqual([ids(p), p.total, p.excluded()], [['n2', 'n0', 'n1'], 5, []], which)
    }
})

// ---- changes made elsewhere -------------------------------------------------

test('an item deleted elsewhere and restored comes back in its place', () => {
  const b = item('b', { ts: 200 })
  const p = loaded([item('a', { ts: 300 }), b, item('c', { ts: 100 })])
  p.applyDelta({ items: [], deleted: ['b'], pending: 0 }, {})
  assert.deepEqual([ids(p), p.total], [['a', 'c'], 2])
  p.applyDelta({ items: [b], deleted: [], pending: 0 }, {})
  assert.deepEqual([ids(p), p.total], [['a', 'b', 'c'], 3])
})

// Oldest first, a page that ended on a card starts the next one after it: left
// for its own page, a restored last card was never seen again.
for (const [how, back] of Object.entries({
  'an Undo': (p: ItemPager, it: UIItem) => {
    p.removeLocal(it.id)
    p.restoreLocal(it, { sort: 'oldest' })
  },
  'a restore': (p: ItemPager, it: UIItem) => {
    p.applyDelta({ items: [], deleted: [it.id], pending: 0 }, { sort: 'oldest' })
    p.applyDelta({ items: [it], deleted: [], pending: 0 }, { sort: 'oldest' })
  },
}))
  test(`oldest first, ${how} brings back the last loaded card at once`, () => {
    const b = item('b', { ts: 2 })
    const p = loaded([item('a', { ts: 1 }), b], 4)
    back(p, b)
    assert.deepEqual(ids(p), ['a', 'b'])
    p.applyPage({ items: [item('c', { ts: 2 }), item('d', { ts: 3 })], next: null })
    assert.deepEqual(ids(p), ['a', 'b', 'c', 'd'])
  })

// An import's cards can share a second, and labelling changes them one by one.
for (const sort of ['oldest', 'newest'])
  test(`${sort} first, a changed card dated as the last loaded one waits for its own page`, () => {
    const p = loaded([item('i1', { ts: sort === 'oldest' ? 1 : 3 }), item('i2', { ts: 2 })], 6)
    p.applyDelta({ items: [item('i6', { ts: 2 })], deleted: [], pending: 0 }, { sort })
    p.applyPage({ items: ['i3', 'i4'].map(id => item(id, { ts: 2 })), next: 'c' })
    p.applyPage({ items: ['i5', 'i6'].map(id => item(id, { ts: 2 })), next: null })
    assert.deepEqual(ids(p), ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'])
  })

// In the trash when its page was read, so no page to come has it either.
test('oldest first, a restored card its page had left out is not lost for sharing the last date', () => {
  const p = loaded([item('a', { ts: 1 }), item('c', { ts: 2 })], 4)
  p.applyDelta({ items: [item('b', { ts: 2 })], deleted: [], pending: 0 }, { sort: 'oldest' })
  p.applyPage({ items: [item('d', { ts: 3 })], next: 'c' })
  assert.deepEqual(ids(p), ['a', 'c', 'b', 'd'])
})

test('one held for Undo here stays hidden', () => {
  const b = item('b', { ts: 200 })
  const p = loaded([item('a', { ts: 300 }), b, item('c', { ts: 100 })])
  p.removeLocal('b')
  p.applyDelta({ items: [b], deleted: [], pending: 0 }, {})
  assert.deepEqual([ids(p), p.total], [['a', 'c'], 2])
})

test('a change updates a known card, places a new one by its date, and drops a deleted one', () => {
  const p = loaded([item('a', { ts: 300 }), item('b', { ts: 200 }), item('c', { ts: 100 })], 9)
  p.applyDelta(
    {
      items: [
        item('b', { ts: 200, tags: ['enriched'] }),
        item('newest', { ts: 999 }),
        item('imported', { ts: 150 }), // an import keeps its original date
        item('further-down', { ts: 50 }), // its own page will bring it
      ],
      deleted: ['c'],
      pending: 0,
    },
    {},
  )
  assert.deepEqual(ids(p), ['newest', 'a', 'b', 'imported'])
  assert.deepEqual((p.slots()[2] as UIItem).tags, ['enriched'])
})

test('with everything loaded, an import older than the last card goes at the end', () => {
  const p = loaded([item('a', { ts: 300 })])
  p.applyDelta({ items: [item('old', { ts: 5 })], deleted: [], pending: 0 }, {})
  assert.deepEqual([ids(p), p.total], [['a', 'old'], 2])
})

test('two new items of the same moment both survive, the later one first', () => {
  const p = loaded([item('n0', { ts: 100 })])
  p.applyDelta({ items: [item('a', { ts: 200 }), item('b', { ts: 200 })], deleted: [], pending: 0 }, {})
  assert.deepEqual(ids(p), ['b', 'a', 'n0'])
})

test('a page that repeats a card a change has just placed does not show it twice', () => {
  const p = loaded([item('a', { ts: 300 }), item('b', { ts: 200 })], 4)
  p.applyPage({ items: [item('b', { ts: 200 }), item('c', { ts: 100 })], next: null })
  assert.deepEqual(ids(p), ['a', 'b', 'c'])
})

test('a change that alters nothing keeps the card it has; one outside the filter adds none', () => {
  const p = loaded([item('a', { ts: 300 })])
  const held = p.slots()[0]
  p.applyDelta({ items: [item('a', { ts: 300 })], deleted: [], pending: 0 }, {})
  assert.equal(p.slots()[0], held)
  p.applyDelta({ items: [item('v', { ts: 999, type: 'video' })], deleted: [], pending: 0 }, { type: 'link' })
  assert.equal(p.total, 1)
})

test('a change heard while a page is on its way is not lost between that page and the next', () => {
  const p = loaded([item('a', { ts: 300 })], 5)
  p.loading = true // read on the server before the changes below
  const changed = [item('new', { ts: 150 }), item('c', { ts: 100, title: 'enriched' })]
  p.applyDelta({ items: changed, deleted: [], pending: 0 }, {})
  p.applyPage({ items: [item('b', { ts: 200 }), item('c', { ts: 100 })], next: 'c2' })
  assert.deepEqual(ids(p), ['a', 'b', 'new', 'c'])
  assert.equal((p.slots()[3] as UIItem).title, 'enriched')
})

// Deleting a link straight after capturing it is the common "wrong link" case,
// and its enrichment lands inside the undo window: the change brought the
// deleted card back on screen, and an Undo after that showed it twice.
test('a change does not bring back an item deleted here', () => {
  const p = loaded([])
  const fresh = item('fresh', { ts: 100, pending: true })
  p.insertLocal(fresh)
  p.removeLocal('fresh')
  p.applyDelta({ items: [item('fresh', { ts: 100, title: 'enriched' })], deleted: [], pending: 0 }, {})
  assert.equal(p.total, 0)
  p.restoreLocal(fresh)
  p.applyDelta({ items: [item('fresh', { ts: 100, title: 'enriched' })], deleted: [], pending: 0 }, {})
  assert.deepEqual(
    p.slots().map(s => (s as UIItem).title),
    ['enriched'],
  )
})

// A library that changes at random while its board is being read, compared with
// the list itself at the end. Every bug this file records was an order of
// events nobody had thought of.
test('whatever happens meanwhile, the board ends up as the library is', () => {
  let seed = 7
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    // Its low bits repeat every few draws: by them, no delete here ever landed.
    return (seed >> 16) % n
  }
  for (let round = 0; round < 200; round++) {
    const oldest = round % 2 === 1
    const query = oldest ? { sort: 'oldest' } : {}
    interface Row {
      id: string
      ts: number
      seq: number
      rev: number
      gone?: boolean
    }
    const rows: Row[] = []
    let rev = 0
    const add = (ts: number) => rows.push({ id: `i${rows.length}`, ts, seq: rows.length, rev: ++rev })
    for (let i = 0; i < 12; i++) add(rnd(8))
    const before = (a: Row, b: Row) => (oldest ? -1 : 1) * (b.ts - a.ts || b.seq - a.seq)
    const list = () => rows.filter(r => !r.gone).sort(before)
    const ui = (r: Row) => item(r.id, { ts: r.ts })
    const page = (after: Row | null, limit: number, exclude: string[]) => {
      const left = list().filter(r => !exclude.includes(r.id))
      const rest = after ? left.filter(r => before(after, r) < 0) : left
      const taken = rest.slice(0, limit)
      const next = rest.length > limit ? JSON.stringify(taken[taken.length - 1]) : null
      return { items: taken.map(ui), next, first: after ? undefined : { ...counts(left.length), since: String(rev) } }
    }
    const p = new ItemPager()
    p.applyPage(page(null, 3, []))
    const held: UIItem[] = []
    const moved = new Set<string>() // undone or restored
    let late: (() => void) | null = null // a page on its way while other things happen
    const poll = () => {
      const since = Number(p.since)
      const changed = rows.filter(r => r.rev > since)
      const deleted = changed.filter(r => r.gone).map(r => r.id)
      p.applyDelta({ items: changed.filter(r => !r.gone).map(ui), deleted, pending: 0 }, query)
      p.since = String(rev)
      p.applyCounts(counts(list().filter(r => !p.excluded().includes(r.id)).length), p.requestCounts())
    }
    const scroll = () => {
      const ask = p.need(ids(p).length)
      if (!ask) return
      p.loading = true
      const answer = page(ask.cursor ? JSON.parse(ask.cursor) : null, 3, p.excluded())
      const req = p.requestCounts()
      late = () => p.applyPage(answer, undefined, req)
    }
    const land = () => {
      late?.()
      late = null
    }
    const settle = () => {
      const h = held.pop()
      if (!h) return
      if (rnd(2)) {
        p.restoreLocal(h, query)
        moved.add(h.id)
      } else {
        Object.assign(rows.find(r => r.id === h.id) ?? {}, { gone: true, rev: ++rev })
        p.deleteLanded(h.id)
      }
    }
    for (let step = 0; step < 25; step++) {
      const what = rnd(8)
      const trash = rows.filter(r => r.gone)
      if (what === 0) add(rnd(8))
      else if (what === 1 && list().length) Object.assign(list()[rnd(list().length)], { gone: true, rev: ++rev })
      else if (what === 2 && !held.length && ids(p).length) {
        const at = rnd(ids(p).length)
        held.push(p.slots()[at] as UIItem)
        p.removeLocal(held[0].id)
      } else if (what === 3) settle()
      else if (what === 4) poll()
      else if (what === 5 && trash.length) {
        const back = trash[rnd(trash.length)]
        Object.assign(back, { gone: false, rev: ++rev })
        moved.add(back.id)
      } else if (late) land()
      else scroll()
    }
    settle()
    land()
    poll()
    while (p.need(1e9)) {
      scroll()
      land()
    }
    const want = list()
    assert.deepEqual(ids(p).sort(), want.map(r => r.id).sort(), `round ${round}`)
    assert.deepEqual(
      p.slots().map(s => (s as UIItem).ts),
      want.map(r => r.ts),
      `round ${round}`,
    )
    // One undone or restored may have changed places with others of its moment.
    assert.deepEqual(
      ids(p).filter(id => !moved.has(id)),
      want.map(r => r.id).filter(id => !moved.has(id)),
      `round ${round}`,
    )
    assert.equal(p.slots().length, ids(p).length)
  }
})

// ---- counts --------------------------------------------------------------

test('a count replaces the chips and leaves the cards alone', () => {
  const p = loaded(run(2))
  const before = p.slots()
  assert.equal(p.applyCounts(counts(2, { types: { link: 1 } }), p.requestCounts()), true)
  assert.deepEqual(p.facets.types, { link: 1 })
  assert.equal(p.slots(), before)
})

test('only the newest count applies, whichever answer lands last', () => {
  const p = loaded(run(2), 9)
  const one = p.requestCounts()
  const two = p.requestCounts()
  assert.equal(p.applyCounts(counts(5, { types: { link: 1 } }), two), true)
  assert.equal(p.applyCounts(counts(6, { types: { link: 2 } }), one), false)
  assert.deepEqual([p.facets.types, p.total], [{ link: 1 }, 5])
})

// ---- changing the query ----------------------------------------------------

test('a new query keeps the old results on screen until its first page lands', () => {
  // Emptying on the click unmounted Everything's chip strip (built from
  // facets) and blanked the board for a whole round-trip: the "blink".
  const p = new ItemPager()
  p.applyPage(first(run(3), 3, { types: { link: 3 } }))
  p.beginQuery()
  assert.deepEqual([ids(p), p.facets.types], [['n0', 'n1', 'n2'], { link: 3 }])
  assert.equal(p.need(500), null, 'nothing more is asked for against the old list')
  p.applyPage(first([item('v')], 1, { types: { video: 1 } }))
  assert.deepEqual([ids(p), p.facets.types], [['v'], { video: 1 }])
})

test('a page of a query since replaced is dropped', () => {
  const p = new ItemPager()
  const one = p.beginQuery()
  const two = p.beginQuery()
  assert.equal(p.applyPage(first([item('old')]), one), false)
  p.applyPage(first([item('new')]), two)
  p.applyPage(first([item('old')]), one)
  assert.deepEqual(ids(p), ['new'])
})

test('a count sent before a switch is dropped once the new page lands; one sent after survives it', () => {
  const p = loaded(run(2))
  const stale = p.requestCounts()
  const gen = p.beginQuery()
  const pageReq = p.requestCounts()
  const newer = p.requestCounts() // a capture, mid-switch
  p.applyCounts(counts(3, { types: { video: 3 } }), newer)
  assert.equal(p.slots().length, 2, 'the old cards are still the ones on screen')
  p.applyPage({ ...first(run(2), 2, { types: { video: 2 } }), next: 'c' }, gen, pageReq)
  assert.deepEqual([p.facets.types, p.total], [{ video: 3 }, 3])
  assert.equal(p.applyCounts(counts(9), stale), false)
})

test('reset clears state for a new query', () => {
  const p = loaded(run(3))
  p.reset()
  assert.deepEqual([p.total, p.slots()], [0, []])
})

test('thumbless reports loaded Instagram cards without a picture', () => {
  const p = loaded(
    [
      item('a', { type: 'video', url: 'https://www.instagram.com/reel/1/' }),
      item('b', { type: 'video', url: 'https://www.instagram.com/reel/2/', thumb: '/api/v1/files/x' }),
      item('c', { url: 'https://example.com' }),
    ],
    4,
  )
  assert.deepEqual(p.thumbless(0, 3), ['a'])
})

// ---- how often to ask what changed -----------------------------------------

test('an idle board still polls, so an item saved from the phone reaches it', () => {
  assert.equal(loaded(run(3)).pollDelay(0), 4000)
})

test('the poll runs hot for an item just captured, and slows for a big backlog', () => {
  const p = new ItemPager()
  p.applyPage(first(run(3), 3, { pending: 80 }))
  assert.equal(p.pollDelay(0), 15000)
  p.insertLocal(item('fresh', { pending: true }))
  p.watch(['fresh'], 0, 90_000)
  assert.equal(p.pollDelay(0), 1200)
})

test('watch keeps a freshly captured item counted while it is still pending', () => {
  const p = new ItemPager()
  p.insertLocal(item('fresh', { pending: true }))
  p.watch(['fresh'], 1000, 90000)
  assert.equal(p.watchingCount(1000), 1)
  assert.equal(p.watchingCount(89000), 1, 'still within ttl')
  assert.equal(p.watchingCount(91001), 0, 'expired')
})

test('watchingCount drops an item as soon as enrichment clears its pending flag', () => {
  const p = new ItemPager()
  p.insertLocal(item('fresh', { pending: true }))
  p.watch(['fresh'], 1000, 90000)
  p.applyDelta({ items: [item('fresh', { pending: false, title: 'enriched' })], deleted: [], pending: 0 }, {})
  assert.equal(p.watchingCount(2000), 0)
})

test('watchingCount drops an item that left the view', () => {
  const p = new ItemPager()
  p.insertLocal(item('fresh', { pending: true }))
  p.watch(['fresh'], 1000, 90000)
  p.removeLocal('fresh')
  assert.equal(p.watchingCount(2000), 0)
})

test('reset() clears watched captures from the previous query', () => {
  const p = new ItemPager()
  p.insertLocal(item('fresh', { pending: true }))
  p.watch(['fresh'], 1000, 90000)
  p.reset()
  assert.equal(p.watchingCount(1000), 0)
})

const pendingDelta = (pending: number) => ({ items: [], deleted: [], pending })

test('pendingEta: nothing until two minutes and five items have gone by', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(100), {}, 0)
  p.applyDelta(pendingDelta(80), {}, 60_000)
  assert.equal(p.pendingEta(60_000), null, 'one minute is not a rate')

  const q = new ItemPager()
  q.applyDelta(pendingDelta(100), {}, 0)
  q.applyDelta(pendingDelta(97), {}, 600_000)
  assert.equal(q.pendingEta(600_000), null, 'three items is not a rate')
})

test('pendingEta: the count left at the rate it has fallen', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(100), {}, 0)
  p.applyDelta(pendingDelta(80), {}, 120_000)
  assert.equal(p.pendingEta(120_000), 480_000, '20 done in 2 min, 80 left → 8 min')
  p.applyDelta(pendingDelta(80), {}, 180_000) // a stall — no further progress
  assert.equal(p.pendingEta(180_000), 720_000, 'a stall stays in the rate: 80 left at 20/2min over 3min')
})

test('pendingEta: items added mid-run join the drain rather than restart it', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(100), {}, 0)
  p.applyDelta(pendingDelta(80), {}, 120_000)
  p.applyDelta(pendingDelta(130), {}, 120_000) // a save or second import adds 50
  assert.equal(p.pendingEta(120_000), 780_000, '20 done in 2 min, 130 left → 13 min')
})

test('pendingEta: a count that drained to zero starts a new window when it rises', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(10), {}, 0)
  p.applyDelta(pendingDelta(0), {}, 600_000)
  p.applyDelta(pendingDelta(50), {}, 700_000)
  p.applyDelta(pendingDelta(40), {}, 820_000)
  assert.equal(p.pendingEta(820_000), 480_000, '10 done in 2 min, 40 left → 8 min')
})

test('pendingEta: a query switch does not restart the estimate', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(100), {}, 0)
  p.reset()
  p.applyDelta(pendingDelta(80), {}, 120_000)
  assert.equal(p.pendingEta(120_000), 480_000)
})

test('pendingEta: nothing pending, nothing to estimate', () => {
  const p = new ItemPager()
  p.applyDelta(pendingDelta(10), {}, 0)
  p.applyDelta(pendingDelta(0), {}, 600_000)
  assert.equal(p.pendingEta(600_000), null)
})
