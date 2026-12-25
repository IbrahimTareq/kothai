import assert from 'node:assert/strict'
import test from 'node:test'
import { transcriptOf } from '@kothai/api/transcript'
import { passagesOf, saidAt } from '../../apps/mobile/src/lib/said.ts'

const words = (p: ReturnType<typeof passagesOf>[number]) => p.parts.map(x => x.text).join('')
const LONG = 'This is one sentence of the talk, long enough to matter. '

test('a minute of speech is read as short passages, each still where it stands in the text', () => {
  const text = transcriptOf([
    { at: 0, text: LONG.repeat(12) },
    { at: 60, text: 'He read [a line] out.' },
  ])
  const passages = passagesOf(text)
  assert.equal(passages.length, 5)
  assert.ok(passages.every(p => words(p).length <= 320))
  for (const { text: said, at } of passages.flatMap(p => p.parts)) assert.equal(text.slice(at, at + said.length), said)
  assert.equal(words(passages[4]), 'He read [a line] out.', 'the time is not among the words')
  assert.deepEqual(
    passages.map(p => p.opens),
    [true, false, false, false, true],
  )
})

test('the time of a passage is worked out within its stretch, and not over a silence', () => {
  const seconds = (next: number) =>
    passagesOf(`[0:00] ${LONG.repeat(12).trim()}\n\n[${next / 60}:00] After.`).map(p => p.seconds)
  assert.deepEqual(seconds(60), [0, 15, 30, 45, 60])
  const slow = seconds(600)
  assert.ok((slow[3] ?? 0) < 90, String(slow))
})

test('captions with no full stops are cut too, and someone else speaking starts a passage', () => {
  const passages = passagesOf(`[0:00] ${'word '.repeat(200)}\n\n[1:00] Ready? >> Yes. >> Go.`)
  assert.ok(passages.slice(0, -3).every(p => words(p).length <= 325))
  assert.deepEqual(
    passages.slice(-3).map(p => words(p).trim()),
    ['Ready?', 'Yes.', 'Go.'],
  )
})

test('the passage being said is the last one begun', () => {
  const passages = passagesOf('[0:00] One.\n\n[1:00] Two.\n\nOnly the first 4 hours were kept.')
  assert.equal(saidAt(passages, null), undefined)
  assert.equal(saidAt(passages, 59)?.seconds, 0)
  assert.equal(saidAt(passages, 9999)?.seconds, 60, 'never the line nobody said')
})
