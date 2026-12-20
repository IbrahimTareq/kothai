// New tags snap to an existing one that means the same, so the library
// converges on one form ("cooking" becomes the "recipes" already there).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, ownerId } from '../../../apps/server/core/db/open.ts'
import { tagVectors } from '../../../apps/server/core/db/tags.ts'
import { learnTags, matchTags, nearestTag } from '../../../apps/server/understand/tag-match.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})
const VECS: Record<string, number[]> = { recipes: [1, 0, 0], cooking: [0.97, 0.24, 0], travel: [0, 1, 0] }
const embed = async (tag: string) => VECS[tag] || [0, 0, 1]
const match = (tags: string[], e = embed, key = 'm1') => matchTags(u, key, tags, e)
const size = (key = 'm1') => tagVectors(u, key).length

test('nearestTag answers the best entry at or above the threshold, else null', () => {
  const entries: [string, number[]][] = [
    ['recipes', [1, 0, 0]],
    ['travel', [0, 1, 0]],
  ]
  assert.equal(nearestTag([0.97, 0.24, 0], entries, 0.88), 'recipes')
  assert.equal(nearestTag([0.2, 0.9, 0.4], entries, 0.99), null)
  assert.equal(nearestTag([1, 0, 0], [], 0.88), null)
})

test('a near-duplicate snaps to the existing tag, anything else is added', async () => {
  await match(['recipes'])
  assert.deepEqual(await match(['cooking']), ['recipes'])
  assert.deepEqual(await match(['travel']), ['travel'])
  assert.equal(size(), 2)
})

test('a tag already known is not embedded again', async () => {
  let calls = 0
  const counting = async (t: string) => {
    calls++
    return embed(t)
  }
  await match(['recipes'], counting)
  await match(['recipes'], counting)
  assert.equal(calls, 1)
})

test('two that collapse into one are listed once', async () => {
  await match(['recipes'])
  assert.deepEqual(await match(['cooking', 'recipes']), ['recipes'])
})

test('an item’s new tags are embedded at once, not one round trip after another', async () => {
  let inFlight = 0
  let most = 0
  await match(['recipes', 'travel', 'baking'], async t => {
    most = Math.max(most, ++inFlight)
    await new Promise(r => setImmediate(r))
    inFlight--
    return embed(t)
  })
  assert.equal(most, 3)
})

test('a near-duplicate later in the same list snaps to the earlier one', async () => {
  let calls = 0
  const out = await match(['recipes', 'cooking', 'recipes'], async t => {
    calls++
    return embed(t)
  })
  assert.deepEqual(out, ['recipes'])
  assert.equal(size(), 1)
  assert.equal(calls, 2, 'a repeated tag is embedded once')
})

test('when embedding fails the tags are kept as they came', async () => {
  const out = await match(['newtag'], async () => {
    throw new Error('down')
  })
  assert.deepEqual(out, ['newtag'])
  assert.deepEqual(await match([]), [])
})

test('another model’s vectors are not compared with', async () => {
  await match(['recipes'], embed, 'm1')
  assert.deepEqual(await match(['cooking'], embed, 'm2'), ['cooking'])
})

test('learnTags adds tags a person typed as targets, without changing them', async () => {
  await learnTags(u, 'm1', ['recipes', 'travel'], embed)
  assert.equal(size(), 2)
  assert.deepEqual(await match(['cooking']), ['recipes'])
})

// Indexing a whole library learns thousands, four items at a time: all of an
// item's tags at once put 29 requests in flight, well past what the job list
// allows a provider.
test('learnTags asks for one at a time, and keeps what it got before a failure', async () => {
  let inFlight = 0
  let most = 0
  const slow = async (t: string) => {
    most = Math.max(most, ++inFlight)
    await new Promise(r => setImmediate(r))
    inFlight--
    if (t === 'baking') throw new Error('down')
    return embed(t)
  }
  await assert.rejects(learnTags(u, 'm1', ['recipes', 'travel', 'baking'], slow), /down/)
  assert.equal(most, 1)
  assert.equal(size(), 2)
})
