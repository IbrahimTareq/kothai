// "Sort my saves": the whole library put into spaces at once, and taken back.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'
import * as ai from '../../../apps/server/ai/index.ts'
import type { Provider } from '../../../apps/server/ai/providers/types.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { createSort, failStopped } from '../../../apps/server/core/db/sorts.ts'
import { getItem, listItems } from '../../../apps/server/core/db/items.ts'
import { clearLibrary } from '../../../apps/server/core/db/library.ts'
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

test('a save still being read waits for its own turn', async () => {
  fill(50, 'Coffee')
  save({ title: 'Coffee later', pending: true })
  assert.equal((await press()).total, 50)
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
