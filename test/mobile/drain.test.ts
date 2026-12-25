import assert from 'node:assert/strict'
import test from 'node:test'
import { type Drain, drainOf, drainWords, isBig, share } from '../../apps/mobile/src/lib/drain.ts'

const MIN = 60_000
const run = (counts: [number, number][]) =>
  counts.reduce<Drain | null>((d, [left, minute]) => drainOf(d, left, minute * MIN), null)

test('a few saves are watched on their cards, and an import has a line', () => {
  assert.equal(isBig(run([[3, 0]])), false)
  assert.equal(isBig(run([[1861, 0]])), true)
  assert.equal(run([[0, 0]]), null)
})

test('it goes from nothing to all of it, and more joining it do not start it again', () => {
  const half = run([
    [100, 0],
    [50, 1],
  ])
  assert.ok(half)
  assert.equal(share(half), 0.5)
  const more = drainOf(half, 150, 2 * MIN)
  assert.deepEqual(more, { since: 0, all: 200, left: 150 })
  assert.equal(
    share(
      run([
        [100, 0],
        [0, 5],
      ]) as Drain,
    ),
    1,
  )
})

test('the time left waits until there is a rate to go by', () => {
  const early = run([
    [1861, 0],
    [1850, 0.5],
  ])
  assert.deepEqual(drainWords(early as Drain, 0.5 * MIN), {
    title: 'Reading 1,850 saves',
    detail: 'You can keep using Kothai meanwhile',
  })
  const later = run([
    [1000, 0],
    [900, 5],
  ])
  assert.equal(drainWords(later as Drain, 5 * MIN).detail, 'About 45 min left')
  const long = run([
    [1000, 0],
    [950, 5],
  ])
  assert.equal(drainWords(long as Drain, 5 * MIN).detail, 'About 1.5 hours left')
})

test('it says when it is done, and the next one starts afresh', () => {
  const done = run([
    [1861, 0],
    [0, 40],
  ])
  assert.equal(drainWords(done as Drain, 40 * MIN).title, 'All 1,861 saves read')
  assert.deepEqual(drainOf(done, 30, 50 * MIN), { since: 50 * MIN, all: 30, left: 30 })
})
