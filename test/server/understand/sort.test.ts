// A new save is put in the spaces it belongs in once it is labelled, on the real
// database and job list.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { add, calls, get, jobsLeft, model, process1, queue, reset, u, work } from '../../helpers/work.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { lastSort, startSort, undoSort } from '../../../apps/server/core/sort-library.ts'
import { relabel } from '../../../apps/server/understand/requests.ts'

beforeEach(reset)

const coffee = () => spaces.create(u, { name: 'Coffee', description: 'Beans.', auto: true }).id
const inside = (id: string) => spaces.get(u, id)?.itemIds
const first = async () => [[0]]

test('a new save lands in the space it belongs in, judged by its label', async () => {
  spaces.create(u, { name: 'By hand' })
  const space = coffee()
  model.sort = first
  const item = await process1({ siteText: 'About beans' })
  assert.deepEqual(calls.sort, [[[{ name: 'Coffee', holds: 'Beans.' }], [{ title: 'Labelled title', summary: 'S' }]]])
  assert.deepEqual(inside(space), [item.id])
  assert.ok(item.sortedAt)
  assert.deepEqual(jobsLeft(), [])
})

test('with no space Kothai adds to, no model is asked', async () => {
  spaces.create(u, { name: 'By hand' })
  assert.equal((await process1({ siteText: 'About beans' })).sortedAt, null)
  assert.equal(calls.sort.length, 0)
})

test('one that fits nowhere is not asked about again, and a re-tag never sorts', async () => {
  coffee()
  const { id, sortedAt } = await process1({ siteText: 'About beans' })
  assert.ok(sortedAt)
  relabel(u, id)
  await work()
  assert.equal(calls.sort.length, 1)
  // Nor one from before, which only a press sorts.
  const old = add({ url: 'https://example.com/old', siteText: 'About beans', fetchedAt: '2026-01-01T00:00:00.000Z' })
  relabel(u, old.id)
  await work()
  assert.equal(calls.sort.length, 1)
})

test('taken out by hand while the model was asked, it stays out', async () => {
  const space = coffee()
  model.sort = async () => {
    const [id] = ids()
    spaces.addItems(u, space, [id])
    spaces.removeItem(u, space, id)
    return [[0]]
  }
  const { id } = add({ siteText: 'About beans' })
  const ids = () => [id]
  queue(id, 'fetch')
  await work()
  assert.deepEqual(inside(space), [])
})

test('a space whose switch went off while the model was asked gets nothing', async () => {
  const space = coffee()
  model.sort = async () => {
    spaces.update(u, space, { auto: false })
    return [[0]]
  }
  await process1({ siteText: 'About beans' })
  assert.deepEqual(inside(space), [])
})

test('an answer that cannot be read is tried again later, and the save is indexed meanwhile', async () => {
  coffee()
  model.sort = async () => null
  const item = await process1({ siteText: 'About beans' })
  assert.deepEqual(jobsLeft(), ['sort waiting 1'])
  assert.ok(calls.embed.length > 0, 'indexed')
  assert.equal(get(item.id).pending, false)
})

test('undoing the press takes back what was sorted into its spaces since', async () => {
  for (let i = 0; i < 50; i++) add({ url: `https://x/${i}`, title: `Coffee ${i}` })
  model.pick = async () => [{ name: 'Coffee', holds: 'Beans.' }]
  model.sort = async (_, saves) => saves.map(() => [0])
  startSort(u)
  while (lastSort(u)?.state === 'running') await new Promise(r => setTimeout(r, 1))
  const { id } = await process1({ url: 'https://x/new', siteText: 'About beans' })
  assert.ok(spaces.all(u)[0].itemIds.includes(id))
  assert.equal(lastSort(u)?.left, 0, 'and the press is not said to have sorted it')
  undoSort(u)
  assert.deepEqual(spaces.all(u), [])
})
