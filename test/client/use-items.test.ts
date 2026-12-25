// The hooks that drive the pager, mounted for real against a stand-in server.
// The pager's own tests cannot see a request that fails and is never sent again.
import { mock, test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { parseHTML } from 'linkedom'

// The app's imports leave the extension to Vite.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (e) {
      if (!specifier.startsWith('.')) throw e
      return next(`${specifier}.ts`, context)
    }
  },
})

const { document } = parseHTML('<div id="root"></div>')
let reloads = 0
Object.assign(globalThis, {
  window: globalThis,
  document,
  IS_REACT_ACT_ENVIRONMENT: true,
  location: { reload: () => reloads++ },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useItems } = await import('../../apps/web/data/useItems.ts')
const { useSpaceMembers } = await import('../../apps/web/data/useSpaceMembers.ts')
type Source = ReturnType<typeof useItems>

// ---- a server ------------------------------------------------------------
const all = Array.from({ length: 700 }, (_, i) => ({
  id: `i${i}`,
  type: 'link',
  url: `https://x.test/${i}`,
  title: `${i}`,
  createdAt: new Date(1e12 - i * 1000).toISOString(),
  tags: [],
  slides: [],
}))
let have: typeof all = all
let failNext = 0 // how many item pages to fail
let onlyPages = false // fail only pages after the first
let resync = false
let changes: (() => unknown) | null = null // what /changes answers, when not "nothing"
let similar: () => unknown = () => [] // what /items/similar answers: its items
const asked: string[] = []
globalThis.fetch = (async (input: string) => {
  const url = new URL(input, 'http://h')
  asked.push(url.pathname + (url.searchParams.has('cursor') ? ' next' : ''))
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  if (url.pathname.endsWith('/changes')) {
    if (!url.searchParams.get('since')) return answer(400, { error: 'bad cursor', code: 'bad_cursor' })
    if (changes) return answer(200, await changes())
    return answer(
      200,
      resync
        ? { resync: true, cursor: 's' }
        : { cursor: 's', items: [], deleted: [], pending: 0, spacesChanged: false },
    )
  }
  if (url.pathname.endsWith('/items/similar')) return answer(200, { items: await similar() })
  const from = Number(url.searchParams.get('cursor') ?? 0)
  if (failNext > 0 && (from > 0 || !onlyPages)) {
    failNext--
    throw new TypeError('offline')
  }
  const exclude = (url.searchParams.get('exclude') ?? '').split(',')
  const list = have.filter(i => !exclude.includes(i.id))
  const limit = Number(url.searchParams.get('limit'))
  const counts = { total: list.length, facets: { types: {}, sources: {} }, pending: 0, since: 's' }
  return answer(200, {
    items: list.slice(from, from + limit),
    next: from + limit < list.length ? String(from + limit) : null,
    ...(from ? {} : { first: counts }),
  })
}) as typeof fetch

// ---- mounting --------------------------------------------------------------
const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => new Promise(r => setImmediate(r)))
}
const wait = async (ms: number) => {
  await act(async () => mock.timers.tick(ms))
  await settle()
}
let unmount = () => {}
async function mount<P extends object, R>(use: (props: P) => R, props: P) {
  mock.timers.enable({ apis: ['setTimeout'] })
  const seen: { now?: R } = {}
  const Probe = (p: P) => {
    seen.now = use(p)
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  const render = async (p: P) => {
    await act(async () => root.render(createElement(Probe, p)))
    await settle()
  }
  unmount = () => act(() => root.unmount())
  await render(props)
  return { render, now: () => seen.now as R }
}
afterEach(() => {
  unmount()
  mock.timers.reset()
  have = all
  failNext = 0
  onlyPages = resync = false
  changes = null
  similar = () => []
  reloads = 0
  asked.length = 0
})
const loaded = (s: Source) => s.slots.filter(x => !('ph' in x)).length

// ---- tests -----------------------------------------------------------------
test('a board whose first request fails asks again by itself', async () => {
  failNext = 1
  const board = await mount(() => useItems({}), {})
  assert.deepEqual([board.now().ready, loaded(board.now())], [false, 0])
  await wait(5000)
  assert.deepEqual([board.now().ready, loaded(board.now())], [true, 120])
})

test('a filter whose first request fails does not leave the old cards under the new chip', async () => {
  const board = await mount((p: { type?: string }) => useItems(p), {})
  failNext = 1
  have = all.slice(0, 5)
  await board.render({ type: 'video' })
  await wait(1)
  await wait(5000)
  assert.deepEqual([board.now().ready, loaded(board.now())], [true, 5])
})

test('a page that fails is asked for again without a scroll', async () => {
  const board = await mount(() => useItems({}), {})
  onlyPages = true
  failNext = 1
  await act(async () => board.now().ensure(0, 300))
  await settle()
  assert.equal(loaded(board.now()), 120)
  await wait(5000)
  assert.ok(loaded(board.now()) > 300)
})

test('a library replaced elsewhere reloads the page: every view holds the old one', async () => {
  await mount(() => useItems({}), {})
  resync = true
  await wait(5000)
  assert.equal(reloads, 1)
})

const space = (itemIds: string[]) =>
  ({ id: 's', name: 'S', itemIds, removedIds: [], tags: [], count: itemIds.length, covers: [], createdAt: '' }) as const
type Members = Parameters<typeof useSpaceMembers>
const members = (p: { space: Members[0] }) => useSpaceMembers(p.space, true)
const idsOf = (n: number, from = 0) => all.slice(from, n).map(i => i.id)

test('a canvas waits for every member, however the pages arrive', async () => {
  onlyPages = true
  failNext = 1
  const view = await mount(members, { space: space(idsOf(700)) as unknown as Members[0] })
  assert.equal(view.now().membersReady, false)
  await wait(5000)
  assert.deepEqual([view.now().membersReady, view.now().collItems.length], [true, 700])
})

// Its Undo put the item back in the space and never back on the canvas, which
// then dropped the card's place and lines and saved that.
test('an item taken out of a space and put back is there again', async () => {
  have = all.slice(0, 3)
  const before = space(['i0', 'i1', 'i2']) as unknown as Members[0]
  const view = await mount(members, { space: before })
  await act(async () => view.now().takeOut('i1'))
  const ids = () => view.now().collItems.map(i => i.id)
  assert.deepEqual(ids(), ['i0', 'i2'])
  await view.render({ space: space(['i0', 'i2']) as unknown as Members[0] })
  assert.deepEqual(ids(), ['i0', 'i2'])
  await view.render({ space: space(['i1', 'i0', 'i2']) as unknown as Members[0] })
  assert.deepEqual(ids(), ['i1', 'i0', 'i2'])
})

// Everything drew only its title on a blank page while the server was away.
test('a board that cannot load says so until it does, and can be told to try now', async () => {
  failNext = 2
  const board = await mount(() => useItems({}), {})
  assert.equal(board.now().failed, true)
  await act(async () => board.now().retry())
  await settle()
  assert.equal(board.now().failed, true)
  await act(async () => board.now().retry())
  await settle()
  assert.deepEqual([board.now().failed, loaded(board.now())], [false, 120])
})

test('a later page that fails leaves the loaded cards up', async () => {
  const board = await mount(() => useItems({}), {})
  onlyPages = true
  failNext = 1
  await act(async () => board.now().ensure(0, 300))
  await settle()
  assert.equal(board.now().failed, false)
})

const delta = (items: unknown[], deleted: string[]) => ({
  cursor: 's',
  items,
  deleted,
  pending: 0,
  spacesChanged: false,
})
const shown = (s: Source) => s.slots.map(i => i.id)

// The board does not poll while Settings is open, and the first page it loads
// on the way back is already past the restore: no change would ever carry it.
for (const heard of [false, true])
  test(`deleted, then restored on the Trash page, a card is back on the board (a poll ${heard ? 'told' : 'did not tell'} of the delete)`, async () => {
    have = all.slice(0, 3)
    const board = await mount((p: { on: boolean }) => useItems({}, p.on), { on: true })
    await act(async () => board.now().removeLocal('i1'))
    have = [all[0], all[2]]
    await act(async () => board.now().deleteLanded('i1'))
    if (heard) {
      changes = () => delta([], ['i1'])
      await wait(5000)
      changes = null
    }
    assert.deepEqual([shown(board.now()), board.now().total], [['i0', 'i2'], 2])
    await board.render({ on: false })
    have = all.slice(0, 3)
    await board.render({ on: true })
    assert.deepEqual([shown(board.now()), board.now().total], [['i0', 'i1', 'i2'], 3])
  })

// A save starts a fast poll without waiting for a slow one still out.
test('a poll answered late does not bring back what a newer one said was deleted', async () => {
  have = all.slice(0, 3)
  const polls: ((v: unknown) => void)[] = []
  changes = () => new Promise(done => polls.push(done))
  const board = await mount(() => useItems({}), {})
  await wait(4000)
  await act(async () => board.now().insertLocal({ id: 'new', ts: 2e12, type: 'link', tags: [], pending: true }))
  await wait(1200)
  assert.equal(polls.length, 2)
  have = [all[0], all[2]]
  polls[1](delta([], ['i1']))
  await settle()
  polls[0](delta([all[1]], []))
  await settle()
  assert.deepEqual(shown(board.now()), ['new', 'i0', 'i2'])
})

// Read from the source: nothing here can mount a .tsx hook.
test('a delete that lands is told to the board and to the open space, before the counts are asked for', () => {
  const src = readFileSync(new URL('../../apps/web/app/useItemWrites.tsx', import.meta.url), 'utf8')
  const landed = src.slice(src.indexOf('API.deleteItem('), src.indexOf('.catch(', src.indexOf('API.deleteItem(')))
  assert.match(
    landed,
    /notes\.deleteLanded\(h\.item\.id\)[\s\S]*spaceNotes\.current\?\.deleteLanded\(h\.item\.id\)[\s\S]*notes\.refreshCounts\(\)/,
  )
})

// ---- similar in meaning --------------------------------------------------
const meant = (id: string) => ({ ...all[0], id, title: id })
const similarOf = (s: Source) => s.similar.map(i => i.id)

test('similar shows below the exact matches once they end', async () => {
  have = all.slice(0, 130)
  similar = () => [meant('s1'), meant('s2')]
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  assert.deepEqual([loaded(board.now()), similarOf(board.now())], [120, []])
  await act(async () => board.now().ensure(0, 130))
  await settle()
  assert.deepEqual([loaded(board.now()), similarOf(board.now())], [130, ['s1', 's2']])
})

test('similar shows at once when nothing matches exactly', async () => {
  have = []
  similar = () => [meant('s1')]
  const board = await mount(() => useItems({ q: 'that pasta thing' }), {})
  assert.deepEqual([board.now().total, similarOf(board.now())], [0, ['s1']])
})

test('an item in both lists shows once, as exact', async () => {
  have = all.slice(0, 3)
  similar = () => [all[1], meant('s1')]
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  assert.deepEqual([shown(board.now()), similarOf(board.now())], [['i0', 'i1', 'i2'], ['s1']])
})

test('exact results render before similar arrives', async () => {
  have = all.slice(0, 3)
  let arrive = (_: unknown) => {}
  similar = () => new Promise(done => (arrive = done))
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  assert.deepEqual([board.now().ready, loaded(board.now()), similarOf(board.now())], [true, 3, []])
  arrive([meant('s1')])
  await settle()
  assert.deepEqual(similarOf(board.now()), ['s1'])
})

// The server answers an empty search with nothing; asking was a wasted request per board.
test('a board with no search asks for nothing similar', async () => {
  await mount(() => useItems({}), {})
  assert.ok(!asked.some(a => a.endsWith('/items/similar')), asked.join(' '))
})

test('a similar answer for an earlier search is not shown under the next', async () => {
  have = []
  const answers: ((v: unknown) => void)[] = []
  similar = () => new Promise(done => answers.push(done))
  const board = await mount((p: { q: string }) => useItems(p), { q: 'pasta' })
  await board.render({ q: 'bread' })
  await wait(150)
  answers[1]([meant('bread')])
  await settle()
  answers[0]([meant('pasta')])
  await settle()
  assert.deepEqual(similarOf(board.now()), ['bread'])
})

test('a similar card deleted leaves at once, comes back on Undo, and stays gone once the delete lands', async () => {
  have = []
  similar = () => [meant('s1'), meant('s2')]
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  await act(async () => board.now().removeLocal('s1'))
  assert.deepEqual(similarOf(board.now()), ['s2'])
  await act(async () => board.now().restoreLocal(meant('s1') as never))
  assert.deepEqual(similarOf(board.now()), ['s1', 's2'])
  await act(async () => board.now().removeLocal('s1'))
  await act(async () => board.now().deleteLanded('s1'))
  await wait(5000)
  assert.deepEqual(similarOf(board.now()), ['s2'])
})

// The item view opens the card it is handed, and saved its next edit over the
// last one: a similar card was a copy that no edit reached.
test('a similar card patched here shows the patch', async () => {
  have = []
  similar = () => [meant('s1')]
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  await act(async () => board.now().patchLocal('s1', { note: 'mine', tags: ['dinner'] }))
  const [card] = board.now().similar
  assert.deepEqual([card.note, card.tags], ['mine', ['dinner']])
})

test('a similar card changed or deleted elsewhere is told by the poll', async () => {
  have = []
  similar = () => [meant('s1'), meant('s2')]
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  changes = () => delta([{ ...meant('s2'), title: 'Renamed' }], ['s1'])
  await wait(5000)
  assert.deepEqual(
    board.now().similar.map(i => [i.id, i.title]),
    [['s2', 'Renamed']],
  )
})

// "Nothing matches" and its Ask showed while meaning was still being asked.
test('a search with nothing exact is still waiting while similar is out', async () => {
  have = []
  let arrive = (_: unknown) => {}
  similar = () => new Promise(done => (arrive = done))
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  assert.deepEqual([board.now().ready, board.now().total, board.now().similarPending], [true, 0, true])
  arrive([])
  await settle()
  assert.equal(board.now().similarPending, false)
})

test('a similar request that fails settles too', async () => {
  have = []
  similar = () => {
    throw new TypeError('offline')
  }
  const board = await mount(() => useItems({ q: 'pasta' }), {})
  assert.equal(board.now().similarPending, false)
})

for (const by of ['the poll', 'Try again'])
  test(`offline, similar is asked for again with the board (${by})`, async () => {
    have = []
    failNext = 1
    similar = () => {
      throw new TypeError('offline')
    }
    const board = await mount(() => useItems({ q: 'pasta' }), {})
    similar = () => [meant('s1')]
    if (by === 'the poll') await wait(5000)
    else {
      await act(async () => board.now().retry())
      await settle()
    }
    assert.deepEqual(similarOf(board.now()), ['s1'])
  })

// Blanked on each keystroke, a search found only by meaning flickered as it was typed.
test('what was similar stays up until the next search has its first page', async () => {
  have = []
  similar = () => [meant('s1')]
  const board = await mount((p: { q: string }) => useItems(p), { q: 'past' })
  similar = () => new Promise(() => {})
  failNext = 1
  await board.render({ q: 'pasta' })
  await wait(150)
  assert.deepEqual([board.now().ready, similarOf(board.now())], [false, ['s1']])
})
