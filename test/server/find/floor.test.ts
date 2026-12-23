// The cut-off for meaning, measured on each library for each model, and the
// question's vector, which waits for it. Vectors here are at a chosen angle
// from the library's, so each control question's best score is known before it
// is measured. A hundred numbers, not two: vectors are stored as bytes, and two
// numbers rounded to bytes move a score by up to 0.01.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as ai from '../../../apps/server/ai/index.ts'
import type { Provider } from '../../../apps/server/ai/providers/types.ts'
import { addItem } from '../../../apps/server/core/db/items.ts'
import { saveVector, withoutVector } from '../../../apps/server/core/db/passages.ts'
import { MARGIN, floorDue, floorFor, measureFloor } from '../../../apps/server/find/floor.ts'
import { queryMeaning } from '../../../apps/server/find/query.ts'
import { embedKey } from '../../../apps/server/understand/embed-key.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

const DIMS = 100
const at = (similarity: number) => [similarity, ...Array(DIMS - 1).fill(Math.sqrt((1 - similarity ** 2) / (DIMS - 1)))]
const ALONG = at(1)

// What the embedding model answers, and every text it was asked for.
let embed: Provider['embedText']
let asked: string[]
beforeEach(async () => {
  fresh()
  asked = []
  embed = async () => ALONG
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          roleEnabled: role => role === 'embed',
          embedText: (text, opts) => {
            asked.push(text)
            return embed(text, opts)
          },
        }),
    },
  )
})

// One item, every passage of it along the first axis under this key.
function library(key: string) {
  const { id } = save({ title: 'Sourdough', note: 'for mum' })
  for (const p of withoutVector(id, key)) saveVector(p, key, ALONG)
}

// Each control question's best score in the library, in turn.
const BEST = [0.3, 0.31, 0.5]
const controls = () => {
  let n = 0
  embed = async () => at(BEST[n++ % BEST.length])
}

test('the floor is the median of the controls’ best scores plus the margin', async () => {
  library('m')
  controls()
  const floor = await measureFloor(u, 'm')
  assert.ok(Math.abs(floor - (0.31 + MARGIN)) < 0.005, String(floor))
  assert.equal(floorFor(u, 'm'), floor)
})

test('a floor taken for another key is not used', async () => {
  library('a')
  controls()
  await measureFloor(u, 'a')
  assert.equal(floorFor(u, 'b'), null)
  assert.equal(floorDue(u, 'b'), true)
  assert.equal(floorDue(u, 'a'), false)
})

test('the floor is due again after 200 new items', async () => {
  library('n')
  controls()
  await measureFloor(u, 'n')
  const add = (n: number) => {
    for (let i = 0; i < n; i++) addItem(u, { type: 'note', url: null, title: `${i}` })
  }
  add(199)
  assert.equal(floorDue(u, 'n'), false)
  add(1)
  assert.equal(floorDue(u, 'n'), true)
})

test('meaning waits for a floor', async () => {
  const key = embedKey(u)
  assert.ok(key)
  library(key)
  assert.equal(await queryMeaning(u, 'what did I save on bread?'), null)
  assert.deepEqual(asked, [], 'nothing is embedded before there is a floor')
  controls()
  const floor = await measureFloor(u, key)
  embed = async () => ALONG
  assert.deepEqual(await queryMeaning(u, 'what did I save on bread?'), { model: key, vector: ALONG, floor })
})

test('a provider failure gives words only', async () => {
  const key = embedKey(u)
  assert.ok(key)
  library(key)
  controls()
  await measureFloor(u, key)
  embed = async () => {
    throw new Error('the embedding service is down')
  }
  assert.equal(await queryMeaning(u, 'anything on sourdough starters?'), null)
})

test('the same question is embedded once', async () => {
  const key = embedKey(u)
  assert.ok(key)
  library(key)
  controls()
  await measureFloor(u, key)
  asked = []
  embed = async () => ALONG
  const q = 'that pasta thing from last week'
  const first = await queryMeaning(u, q)
  const second = await queryMeaning(u, q)
  assert.deepEqual(second, first)
  assert.deepEqual(asked, [q])
})
