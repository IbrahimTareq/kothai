import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Item, SourcePassage } from '@kothai/api'
import { bestFirst, chooseMargin, citesAnswer, heardIn, judge, report } from '../../scripts/eval/judge.ts'
import type { Question, Ranked, SweepRow } from '../../scripts/eval/judge.ts'

const question = (over: Partial<Question> = {}): Question => ({
  id: 'q1',
  q: 'that pasta thing',
  lang: 'en',
  expect: ['b'],
  answer: 'pasta',
  source: 'drafted',
  ...over,
})
const item = (itemId: string, ...texts: string[]): Ranked => ({
  itemId,
  passages: texts.map((text, id) => ({ id, text })),
})

test('found when an expected item is in the top 5, with its rank', () => {
  const verdict = judge(question(), [item('a'), item('b'), item('c')])
  assert.equal(verdict.found, true)
  assert.equal(verdict.rank, 2)
})

test('not found at rank 6', () => {
  const ranked = ['a', 'c', 'd', 'e', 'f', 'b'].map(id => item(id, 'pasta'))
  const verdict = judge(question(), ranked)
  assert.equal(verdict.found, false)
  assert.equal(verdict.cited, false)
  assert.equal(verdict.rank, 6)
})

test('cited when the opened passage holds the answer, ignoring case and spacing', () => {
  const verdict = judge(question({ answer: 'Pasta  alla Norma' }), [item('b', 'Make\npasta alla   norma tonight')])
  assert.equal(verdict.cited, true)
})

test('cited is false when only a later passage holds it', () => {
  const verdict = judge(question(), [item('b', 'a card', 'the pasta')])
  assert.equal(verdict.found, true)
  assert.equal(verdict.cited, false)
})

test('a no-answer question passes only when nothing comes back', () => {
  const none = question({ expect: [], answer: '', source: 'none' })
  assert.deepEqual(judge(none, []), { id: 'q1', found: true, cited: null, rank: null, got: [] })
  assert.deepEqual(judge(none, [item('a', 'x')]), { id: 'q1', found: false, cited: null, rank: null, got: ['a'] })
})

test('report counts by source and lists failures with what came back', () => {
  const questions = [
    question({ id: 'hit' }),
    question({ id: 'miss', q: 'the lost one', source: 'ibrahim', cross: true, kind: 'pdf' }),
    question({ id: 'quiet', q: 'capital of Mongolia', expect: [], answer: '', source: 'none' }),
  ]
  const verdicts = [
    judge(questions[0], [item('b', 'pasta')]),
    judge(questions[1], [item('x'), item('y')]),
    judge(questions[2], [item('z')]),
  ]
  const out = report(verdicts, questions)
  assert.match(out, /^all\s+1\/3\s+1\/2$/m)
  assert.match(out, /^source: drafted\s+1\/1\s+1\/1$/m)
  assert.match(out, /^source: ibrahim\s+0\/1\s+0\/1$/m)
  assert.match(out, /^source: none\s+0\/1\s+-$/m)
  assert.match(out, /^cross\s+0\/1\s+0\/1$/m)
  assert.match(out, /^kind: pdf\s+0\/1\s+0\/1$/m)
  assert.match(out, /miss .*the lost one\n\s+expected b, got x, y/)
  assert.match(out, /quiet .*capital of Mongolia\n\s+expected nothing, got z/)
  assert.doesNotMatch(out, /\bhit\b/)
})

// Ask shows an item's passages in reading order; judged in that order, a long
// article was judged by its opening and not by the passage search found.
test('bestFirst puts the passage search ranked best first, of those the model was shown', () => {
  const hits = [{ itemId: 'a', passages: [{ id: 7 }, { id: 9 }, { id: 3 }] }]
  const shown = [
    {
      item: { id: 'a' },
      passages: [
        { id: 3, text: 'the opening' },
        { id: 7, text: 'the answer, clipped' },
      ],
    },
  ]
  assert.deepEqual(bestFirst(hits, shown), [
    {
      itemId: 'a',
      passages: [
        { id: 7, text: 'the answer, clipped' },
        { id: 3, text: 'the opening' },
      ],
    },
  ])
})

const row = (margin: number, none: number, found: number): SweepRow => ({ margin, none, found, cited: 0 })

test('chooseMargin takes the smallest margin that empties every no-answer question and keeps every find', () => {
  const rows = [row(0, 6, 70), row(0.01, 9, 70), row(0.02, 10, 70), row(0.03, 10, 70), row(0.04, 10, 68)]
  assert.deepEqual(chooseMargin(rows, 10), { margin: 0.02, clean: true })
})

test('a margin that empties them all but loses a find is not clean', () => {
  const rows = [row(0, 8, 70), row(0.01, 10, 69), row(0.02, 10, 66)]
  assert.deepEqual(chooseMargin(rows, 10), { margin: 0.01, clean: false })
})

test('with no margin reaching 10/10, the best no-answer count that loses the fewest finds', () => {
  const rows = [row(0, 5, 70), row(0.01, 8, 69), row(0.02, 8, 70), row(0.03, 8, 70), row(0.04, 7, 60)]
  assert.deepEqual(chooseMargin(rows, 10), { margin: 0.02, clean: false })
})

const source = (id: string, ...passages: [number, string][]): Item =>
  ({
    id,
    passages: passages.map(
      ([n, text]): SourcePassage => ({ n, id: n, kind: 'body', text, at: null, page: null, foundId: null }),
    ),
  }) as Item
const sources = [source('a', [1, 'a card about bread']), source('b', [2, 'Pasta alla   Norma, tonight'])]

test('citesAnswer: a cited passage holds the answer', () => {
  assert.deepEqual(citesAnswer('Try the pasta [2].', sources, 'pasta alla norma'), { numbers: [2], cited: true })
})

test('citesAnswer: citing only a passage without it is not cited', () => {
  assert.equal(citesAnswer('Bread [1].', sources, 'pasta alla norma').cited, false)
})

test('citesAnswer: a number the sources do not hold opens nothing', () => {
  assert.deepEqual(citesAnswer('Somewhere [7].', sources, 'pasta alla norma'), { numbers: [7], cited: false })
})

test('heardIn: a paragraph is heard when most of its opening is, in order', () => {
  const said = 'Right. Which brings us to coffee, and the half-life of it.'
  assert.equal(heardIn(said, 'at night. right, which brings it to coffee and the half'), true)
  assert.equal(heardIn(said, 'coffee to us brings which right'), false)
  assert.equal(heardIn(said, 'something else entirely was being said to us'), false)
})

test('heardIn: a paragraph of fewer than four words needs all of them', () => {
  assert.equal(heardIn('Nunca más.', 'y dijo nunca más, señor'), true)
  assert.equal(heardIn('Nunca más.', 'y dijo nunca'), false)
})
