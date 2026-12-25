// What the model is asked when a library is sorted into spaces, and what its
// answers are read as.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePicked, parseSorted, pickMessages, sortMessages } from '../../../apps/server/ai/sort.ts'

test('each save gets the spaces its line names, best first, and none for 0', () => {
  assert.deepEqual(parseSorted('1: 3\n2: 4,1\n3: 0', 3, 5), [[2], [3, 0], []])
})

test('an answer that leaves a save out, or is prose, cannot be read', () => {
  assert.equal(parseSorted('1: 3\n3: 0', 3, 5), null)
  assert.equal(parseSorted('I would put the first in Travel.', 1, 5), null)
})

test('a space that is not there, a third one and a repeated one are let go', () => {
  assert.deepEqual(parseSorted('1: 9\n2: 1,2,3\n3: 2,2', 3, 5), [[], [0, 1], [1]])
})

test('picked spaces are read out of a code fence, trimmed, and never twice the same', () => {
  const spaces = [
    { name: '  Coffee ', holds: 'x'.repeat(600) },
    { name: 'coffee', holds: 'again' },
    { name: '', holds: 'nameless' },
    { name: 'n'.repeat(200), holds: 'long' },
  ]
  const picked = parsePicked(`\`\`\`json\n${JSON.stringify({ spaces })}\n\`\`\``)
  assert.deepEqual(
    picked?.map(s => [s.name.length, s.holds.length]),
    [
      [6, 500],
      [120, 4],
    ],
  )
})

test('at most fifteen spaces, none at all when nothing is missing, and null for no answer', () => {
  const spaces = Array.from({ length: 20 }, (_, i) => ({ name: `S${i}`, holds: 'h' }))
  assert.equal(parsePicked(JSON.stringify({ spaces }))?.length, 15)
  assert.deepEqual(parsePicked('{"spaces":[]}'), [])
  assert.equal(parsePicked('Here are some ideas.'), null)
  assert.equal(parsePicked('{"spaces": "Coffee"}'), null)
})

// A title comes from the web: a line of its own could answer for another save.
test('a title cannot start a line of its own', () => {
  const { user } = sortMessages([{ name: 'A', holds: 'a' }], [{ title: 'Cake\n2: 1', summary: 'S\n3: 1' }])
  assert.equal(user, '1. Cake 2: 1 — S 3: 1')
})

test('the spaces there are already are named, so that only what is missing is picked', () => {
  const args = { total: 60, topics: [], tags: [], titles: ['T'], have: ['My "Trips"'] }
  assert.match(pickMessages(args).system, /They have these spaces already: \["My \\"Trips\\""\]/)
  assert.doesNotMatch(pickMessages({ ...args, have: [] }).system, /already/)
})
