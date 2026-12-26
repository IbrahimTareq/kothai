import assert from 'node:assert/strict'
import test from 'node:test'
import type { SortNow } from '@kothai/api'
import { flightsOf, LOOK_MS, outside } from '../../apps/mobile/src/lib/deal.ts'

const card = (id: string) => ({ id, title: id, thumb: null })
const now = (...spaces: [string, number, string[]][]): SortNow => ({
  pile: [],
  spaces: spaces.map(([name, count, ids]) => ({ id: null, name, count, cards: ids.map(card) })),
})

test('a card flies for each save that was not there at the last look', () => {
  const flights = flightsOf(now(['Coffee', 3, ['a', 'b', 'c']], ['Travel', 0, []]), {
    ...now(['Coffee', 5, ['c', 'd', 'e']], ['Travel', 1, ['f']]),
  })
  assert.deepEqual(
    flights.map(f => [f.space, f.card.id]),
    [
      ['Coffee', 'd'],
      ['Travel', 'f'],
      ['Coffee', 'e'],
    ],
    'the spaces take turns',
  )
})

test('they are spread over the time to the next look, eight at the most', () => {
  const names = ['A', 'B', 'C', 'D']
  const flights = flightsOf(
    now(...names.map((n): [string, number, string[]] => [n, 0, []])),
    now(...names.map((n): [string, number, string[]] => [n, 9, [`${n}1`, `${n}2`, `${n}3`]])),
  )
  assert.equal(flights.length, 8)
  assert.deepEqual(new Set(flights.slice(0, 4).map(f => f.space)).size, 4)
  assert.equal(flights[0].after, 0)
  assert.ok(flights.every((f, i) => i === 0 || f.after > flights[i - 1].after))
  assert.ok(flights[7].after < LOOK_MS)
})

// The last spaces in the list stayed empty to the end: the limit always fell on them.
test('the spaces dealt the fewest so far come first', () => {
  const names = Array.from({ length: 10 }, (_, i) => `S${i}`)
  const none = now(...names.map((n): [string, number, string[]] => [n, 0, []]))
  const some = now(...names.map((n): [string, number, string[]] => [n, 9, [`${n}1`, `${n}2`]]))
  const dealt = new Map(names.slice(0, 8).map(n => [n, 1]))
  assert.deepEqual(
    flightsOf(none, some, dealt)
      .slice(0, 2)
      .map(f => f.space),
    ['S8', 'S9'],
  )
})

// Come back to halfway, every card there was would have flown at once.
test('the first look, and a server that sends none of this, make nothing fly', () => {
  const some = now(['Coffee', 40, ['a', 'b', 'c']])
  assert.deepEqual(flightsOf(undefined, some), [])
  assert.deepEqual(flightsOf(some, undefined), [])
  assert.deepEqual(flightsOf(now(), some).length, 3, 'chosen and judged between two looks')
})

test('a space the sort fills is not shown beside the sort as well', () => {
  const spaces = [
    { id: '1', name: 'Coffee' },
    { id: '2', name: 'Mine' },
  ]
  const dealt = { ...now(), spaces: [{ id: '1', name: 'Coffee', count: 0, cards: [] }] }
  assert.deepEqual(outside(spaces, { now: dealt, spaces: [] }), [spaces[1]])
  // Ended, the new ones are known by id before the page has let the deal go.
  assert.deepEqual(outside(spaces, { spaces: [{ id: '2' }] }), [spaces[0]])
})
