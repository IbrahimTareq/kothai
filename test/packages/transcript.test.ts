// A transcript's text (packages/api/src/transcript.ts): what the server writes,
// and what the web and the phone read its times back out of.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkdown, plainText } from '@kothai/api/markdown'
import { paragraphsOf, stamp, timeAt, transcriptOf } from '@kothai/api/transcript'

const HOUR = 3600
const CUT = 'Only the first 4 hours were kept.'
const cues = (seconds: number, every: number, text = (i: number) => `cue ${i}`) =>
  Array.from({ length: seconds / every }, (_, i) => ({ at: i * every, text: text(i) }))
const starts = (text: string) => paragraphsOf(text).map(p => p.seconds)

test('a time is minutes and seconds, with hours from an hour', () => {
  assert.equal(stamp(754), '[12:34]')
  assert.equal(stamp(5), '[0:05]')
  assert.equal(stamp(3723), '[1:02:03]')
  assert.equal(stamp(3600), '[1:00:00]')
  assert.equal(stamp(59.9), '[0:59]')
})

test('segments are joined into paragraphs of 30 to 60 seconds', () => {
  assert.deepEqual(starts(transcriptOf(cues(180, 4))), [0, 60, 120], 'with no sentence end, a minute closes one')
  const spoken = transcriptOf(cues(180, 4, i => (i % 9 === 8 ? `cue ${i}.` : `cue ${i}`)))
  assert.deepEqual(starts(spoken), [0, 36, 72, 108, 144], 'a sentence end past 30 seconds closes one')
  assert.match(spoken, /^\[0:00\] cue 0 cue 1 .*cue 8\.\n\n\[0:36\] cue 9 /)
})

test('a piece already as long as a paragraph is one, and a silence does not stretch the one before it', () => {
  const pieces = [0, 35, 75, 130].map(at => ({ at, text: 'no sentence end' }))
  assert.deepEqual(starts(transcriptOf(pieces)), [0, 35, 75, 130])
  assert.deepEqual(starts(transcriptOf([0, 10, 100].map(at => ({ at, text: 'words' })))), [0, 100])
})

test('an hour of speech is kept whole', () => {
  const text = transcriptOf(cues(HOUR, 4))
  assert.ok(text.includes(`cue ${HOUR / 4 - 1}`))
  assert.ok(!text.includes(CUT))
})

test('past four hours it stops and says so', () => {
  const text = transcriptOf(cues(5 * HOUR, 4))
  assert.equal(text.split('\n').at(-1), CUT)
  assert.ok(text.includes(`cue ${(4 * HOUR) / 4 - 1}`))
  assert.ok(!text.includes(`cue ${(4 * HOUR) / 4}`))
})

test('speech with no words in it is no transcript', () => {
  assert.equal(transcriptOf([]), '')
  assert.equal(transcriptOf([{ at: 0, text: '  ' }]), '')
})

test('speech that looks like Markdown stays words', () => {
  for (const said of [
    '# one [x](http://a.b)',
    '- 2 * 3 * 4 `code` \\ **no**',
    '[music] ![p](q)',
    '1. first > last ~~~',
  ]) {
    const text = transcriptOf([{ at: 0, text: said }])
    assert.equal(plainText(text), `[0:00] ${said}`)
    const [block, ...rest] = parseMarkdown(text)
    assert.equal(rest.length, 0)
    assert.ok(block.kind === 'p' && block.spans.every(s => s.kind === 'text'), said)
  }
})

test('a line break inside what was said does not end its paragraph', () => {
  assert.equal(transcriptOf([{ at: 1, text: 'one\n\ntwo' }]), '[0:01] one two')
})

test('timeAt gives the time of the paragraph holding an offset', () => {
  const text = transcriptOf([0, 60, 3700].map(at => ({ at, text: `said at ${at}` })))
  const { at } = paragraphsOf(text)[1]
  assert.equal(text.slice(at, at + 6), '[1:00]')
  assert.equal(timeAt(text, at), 60)
  assert.equal(timeAt(text, text.indexOf('said at 60') + 3), 60)
  assert.equal(timeAt(text, text.length), 3700)
  assert.equal(timeAt(text, 0), 0)
  assert.equal(timeAt('No times here.\n\nNor here [12:34] at all.', 30), null)
})

test('a time that was said is not one of the transcript’s', () => {
  assert.deepEqual(starts(transcriptOf([{ at: 5, text: '[12:34] is what the clock said' }])), [5])
})
