// "Sort my saves": the whole library put into spaces at once, and taken back.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'
import { setAiCredentials } from '../../../apps/server/config.ts'
import * as ai from '../../../apps/server/ai/index.ts'
import type { Provider } from '../../../apps/server/ai/providers/types.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { createSort, failStopped } from '../../../apps/server/core/db/sorts.ts'
import { getItem, listItems, patchItem } from '../../../apps/server/core/db/items.ts'
import { clearLibrary } from '../../../apps/server/core/db/library.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { lastSort, startSort, undoSort } from '../../../apps/server/core/sort-library.ts'

const COFFEE = { name: 'Coffee', holds: 'Beans and brewing.' }
const TRAVEL = { name: 'Travel', holds: 'Places to go.' }

let pick: Provider['pickSpaces']
let sort: Provider['sortSaves']
let picks: Parameters<Provider['pickSpaces']>[0][]
let asked: Parameters<Provider['sortSaves']>[]
// By its title: "Coffee 3" goes in Coffee, and one that names no space in none.
const byTitle: Provider['sortSaves'] = async (into, saves) =>
  saves.map(s => into.flatMap((space, i) => (s.title.startsWith(space.name) ? [i] : [])))

beforeEach(async () => {
  fresh()
  picks = []
  asked = []
  pick = async () => [COFFEE, TRAVEL]
  sort = byTitle
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          roleEnabled: () => true,
          pickSpaces: args => {
            picks.push(args)
            return pick(args)
          },
          sortSaves: (...args) => {
            asked.push(args)
            return sort(...args)
          },
        }),
    },
  )
})

const fill = (n: number, title: string) => Array.from({ length: n }, (_, i) => save({ title: `${title} ${i}` }).id)
async function press() {
  const started = startSort(u)
  assert.ok(typeof started === 'object', String(started))
  while (lastSort(u)?.state === 'running') await new Promise(r => setTimeout(r, 1))
  const ended = lastSort(u)
  assert.ok(ended)
  return ended
}
const named = (name: string) => spaces.all(u).find(s => s.name === name)

test('a press makes the spaces and puts each save where it belongs', async () => {
  const coffee = fill(40, 'Coffee')
  fill(15, 'Travel')
  const odd = fill(5, 'Odd')
  const sorted = await press()
  assert.deepEqual([sorted.state, sorted.done, sorted.total, sorted.left], ['done', 60, 60, 5])
  assert.deepEqual(
    sorted.spaces.map(s => [s.name, s.made, s.count]),
    [
      ['Coffee', true, 40],
      ['Travel', true, 15],
    ],
  )
  // The fullest first on the page, and in each the newest save first.
  assert.deepEqual(
    spaces.all(u).map(s => [s.name, s.auto, s.description]),
    [
      ['Coffee', true, COFFEE.holds],
      ['Travel', true, TRAVEL.holds],
    ],
  )
  assert.deepEqual(named('Coffee')?.itemIds, coffee.toReversed())
  assert.ok([...coffee, ...odd].every(id => getItem(u, id)?.sortedAt))
})

test('a picked space that nothing belongs in is not made', async () => {
  fill(50, 'Coffee')
  await press()
  assert.deepEqual(
    spaces.all(u).map(s => s.name),
    ['Coffee'],
  )
})

test('a lot whose answer cannot be read is asked once more', async () => {
  fill(50, 'Coffee')
  let first = true
  sort = async (...args) => {
    if (!first) return byTitle(...args)
    first = false
    return null
  }
  assert.equal((await press()).state, 'done')
  assert.equal(asked.length, 3, 'two lots, one of them twice')
})

test('when one lot cannot be sorted nothing is filed at all', async () => {
  fill(100, 'Coffee')
  sort = async (into, saves) => (saves.length < 40 ? null : byTitle(into, saves))
  assert.equal((await press()).state, 'failed')
  assert.deepEqual(spaces.all(u), [])
  assert.equal(listItems(u)[0].sortedAt, null)
})

test('a model that is down fails the press, and the next one works', async () => {
  fill(50, 'Coffee')
  pick = async () => {
    throw new Error('down')
  }
  const failed = await press()
  assert.deepEqual([failed.state, failed.error], ['failed', 'down'])
  pick = async () => [COFFEE]
  assert.equal((await press()).state, 'done')
})

test('what the person did meanwhile wins', async () => {
  const mine = spaces.create(u, { name: 'Coffee', auto: true })
  const [out, binned] = fill(50, 'Coffee')
  sort = async (...args) => {
    spaces.addItems(u, mine.id, [out])
    spaces.removeItem(u, mine.id, out)
    if (getItem(u, binned)) trashItem(u, binned)
    return byTitle(...args)
  }
  pick = async () => []
  await press()
  assert.deepEqual([named('Coffee')?.count, named('Coffee')?.itemIds.includes(out)], [48, false])
  assert.ok(!named('Coffee')?.itemIds.includes(binned))
})

test('a space whose switch went off, or that was deleted, meanwhile gets nothing', async () => {
  const off = spaces.create(u, { name: 'Coffee', auto: true })
  const gone = spaces.create(u, { name: 'Travel', auto: true })
  fill(30, 'Coffee')
  fill(30, 'Travel')
  sort = async (...args) => {
    spaces.update(u, off.id, { auto: false })
    spaces.remove(u, gone.id)
    return byTitle(...args)
  }
  pick = async () => []
  assert.deepEqual((await press()).spaces, [])
  assert.deepEqual(
    spaces.all(u).map(s => s.count),
    [0],
  )
})

test('a second press keeps the spaces there are, and sorts only what is in none of them', async () => {
  fill(50, 'Coffee')
  await press()
  fill(3, 'Travel')
  pick = async () => [{ name: 'coffee', holds: 'A twin.' }, TRAVEL]
  asked = []
  const again = await press()
  assert.deepEqual(picks[1].have, ['Coffee'])
  assert.deepEqual(
    asked.map(([into, saves]) => [into.map(s => s.name), saves.length]),
    [[['Coffee', 'Travel'], 3]],
  )
  assert.deepEqual([again.total, again.spaces.map(s => s.name)], [3, ['Travel']])
  assert.equal(spaces.all(u).length, 2)
})

test('a space made by hand is neither filled nor made again', async () => {
  spaces.create(u, { name: 'Coffee' })
  fill(50, 'Coffee')
  await press()
  assert.deepEqual(picks[0].have, ['Coffee'])
  assert.deepEqual(
    asked[0][0].map(s => s.name),
    ['Travel'],
  )
  assert.equal(named('Coffee')?.count, 0)
})

const sortsQueued = () =>
  db()
    .prepare("SELECT item_id FROM jobs WHERE kind = 'sort'")
    .all()
    .map(r => String(r.item_id))

test('a save still being read waits for its own turn', async () => {
  fill(50, 'Coffee')
  save({ title: 'Coffee later', pending: true })
  assert.equal((await press()).total, 50)
  assert.deepEqual(sortsQueued(), [], 'its label comes first, and asks for it')
})

// Its label found no space Kothai adds to, so nothing would ever have sorted it.
test('one whose label came while the press ran gets a turn of its own', async () => {
  fill(50, 'Coffee')
  const { id } = save({ title: 'Coffee later', pending: true })
  sort = async (...args) => {
    db().prepare('DELETE FROM jobs WHERE item_id = ?').run(id)
    patchItem(u, id, { labelledAt: '2026-12-26T00:00:00.000Z' })
    return byTitle(...args)
  }
  await press()
  assert.deepEqual(sortsQueued(), [id])
})

test('a library being tagged again is sorted by the titles it has', async () => {
  for (let i = 0; i < 50; i++) save({ title: `Coffee ${i}`, summary: 'Beans.', pending: true })
  assert.equal((await press()).total, 50)
})

test('a library still being read is told so, not that it is too small', () => {
  for (let i = 0; i < 50; i++) save({ title: 'https://x', pending: true })
  assert.equal(startSort(u), 'reading')
})

test('a second press that files nothing leaves the first one’s undo', async () => {
  fill(50, 'Coffee')
  await press()
  fill(1, 'Odd')
  pick = async () => {
    throw new Error('down')
  }
  const failed = await press()
  assert.deepEqual([failed.state, failed.undo], ['failed', true])
  assert.equal(undoSort(u), true)
  assert.deepEqual(spaces.all(u), [])
  assert.deepEqual([lastSort(u)?.state, lastSort(u)?.undo], ['undone', false])
})

test('undo keeps out what was taken out by hand since', async () => {
  const mine = spaces.create(u, { name: 'Coffee', auto: true })
  const [out] = fill(50, 'Coffee')
  pick = async () => []
  await press()
  spaces.removeItem(u, mine.id, out)
  undoSort(u)
  assert.deepEqual(spaces.get(u, mine.id)?.removedIds, [out])
  await press()
  assert.equal(spaces.get(u, mine.id)?.itemIds.includes(out), false)
})

test('undo leaves a space that holds others, or something of the person’s in the trash', async () => {
  fill(40, 'Coffee')
  fill(20, 'Travel')
  await press()
  const [coffee, travel] = [named('Coffee'), named('Travel')]
  assert.ok(coffee && travel)
  spaces.create(u, { name: 'Beans', parentId: coffee.id })
  const mine = save({ title: 'Mine' }).id
  spaces.addItems(u, travel.id, [mine])
  trashItem(u, mine)
  undoSort(u)
  assert.deepEqual(
    spaces
      .all(u)
      .map(s => s.name)
      .sort(),
    ['Beans', 'Coffee', 'Travel'],
  )
})

test('a model on this machine is asked for one lot at a time', async () => {
  setAiCredentials({ providerId: 'ollama-local', baseUrl: 'http://localhost:11434/v1', apiKey: null })
  fill(200, 'Coffee')
  let [now, most] = [0, 0]
  sort = async (...args) => {
    most = Math.max(most, ++now)
    await new Promise(r => setTimeout(r, 2))
    now--
    return byTitle(...args)
  }
  await press()
  setAiCredentials(null)
  assert.equal(most, 1)
})

test('undo takes back this press and nothing else', async () => {
  const kept = spaces.create(u, { name: 'Travel', auto: true })
  const before = save({ title: 'Mine' }).id
  spaces.addItems(u, kept.id, [before])
  fill(50, 'Coffee')
  fill(5, 'Travel')
  pick = async () => [COFFEE]
  await press()
  assert.equal(undoSort(u), true)
  assert.deepEqual(
    spaces.all(u).map(s => [s.name, s.itemIds]),
    [['Travel', [before]]],
  )
  assert.equal(lastSort(u)?.state, 'undone')
  assert.equal(undoSort(u), true, 'twice is once')
})

test('a space it made stays once the person has made it their own', async () => {
  fill(50, 'Coffee')
  fill(5, 'Travel')
  await press()
  const mine = save({ title: 'Mine' }).id
  const [coffee, travel] = [named('Coffee'), named('Travel')]
  assert.ok(coffee && travel)
  spaces.addItems(u, coffee.id, [mine])
  spaces.update(u, travel.id, { name: 'Trips' })
  undoSort(u)
  assert.deepEqual(
    spaces.all(u).map(s => [s.name, s.itemIds]),
    [
      ['Coffee', [mine]],
      ['Trips', []],
    ],
  )
})

test('a press the server stopped in the middle of is failed at the next start', () => {
  createSort(u, 50)
  failStopped()
  assert.equal(lastSort(u)?.state, 'failed')
  assert.equal(undoSort(u), false, 'nothing was filed')
})

test('one press at a time, and none for a library too small to sort', async () => {
  fill(49, 'Coffee')
  assert.equal(startSort(u), 'too_few')
  fill(1, 'Coffee')
  assert.ok(typeof startSort(u) === 'object')
  assert.equal(startSort(u), 'busy')
  while (lastSort(u)?.state === 'running') await new Promise(r => setTimeout(r, 1))
})

test('a library wiped in the middle of a press gets no spaces from it', async () => {
  fill(50, 'Coffee')
  let wiped = false
  sort = async (...args) => {
    clearLibrary(u)
    wiped = true
    return byTitle(...args)
  }
  startSort(u)
  while (!wiped) await new Promise(r => setTimeout(r, 1))
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual([spaces.all(u), lastSort(u)], [[], null])
})

// The phone draws the sort from this: the names first, then the saves going in.
test('while it runs it says which spaces there will be and what has gone in them', async () => {
  const mine = spaces.create(u, { name: 'Travel', auto: true })
  fill(85, 'Coffee')
  pick = async () => [COFFEE]
  const seen: [string | null, string, number, number][][] = []
  let open = () => {}
  const held = new Promise<void>(done => {
    open = done
  })
  let lots = 0
  sort = async (...args) => {
    if (++lots > 1) await held
    return byTitle(...args)
  }
  const look = () => seen.push((lastSort(u)?.now?.spaces ?? []).map(s => [s.id, s.name, s.count, s.cards.length]))
  startSort(u)
  const { pile } = lastSort(u)?.now ?? { pile: [] }
  look()
  while (!lastSort(u)?.done) await new Promise(r => setTimeout(r, 1))
  look()
  open()
  while (lastSort(u)?.state === 'running') await new Promise(r => setTimeout(r, 1))
  assert.equal(pile.length, 8)
  assert.deepEqual(seen[0], [], 'none are chosen yet')
  assert.deepEqual(seen.at(-1), [
    [mine.id, 'Travel', 0, 0],
    [null, 'Coffee', 40, 3],
  ])
  assert.equal(lastSort(u)?.now, undefined, 'gone once it is done')
})

test('a sort that fails, or whose library is wiped, leaves nothing to look at', async () => {
  fill(50, 'Coffee')
  sort = async () => {
    throw new Error('down')
  }
  assert.equal((await press()).state, 'failed')
  assert.equal(lastSort(u)?.now, undefined)
  sort = async (...args) => {
    clearLibrary(u)
    return byTitle(...args)
  }
  startSort(u)
  while (lastSort(u)) await new Promise(r => setTimeout(r, 1))
  assert.equal(lastSort(u)?.now, undefined)
})
