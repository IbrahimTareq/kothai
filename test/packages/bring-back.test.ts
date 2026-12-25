// Why an old save came back, in a line.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { whyNow } from '@kothai/api/bring-back'

const NOW = new Date(2026, 11, 25).getTime()
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString()
const why = (title: string, createdAt: string) =>
  whyNow({ item: { createdAt: at(2025, 6, 10) }, because: { title, createdAt } }, NOW)

test('the recent save it is like, and when that was saved', () => {
  assert.equal(
    why('Every Action Is a Vote for Who You Become', at(2026, 8, 20)),
    'Like “Every Action Is a Vote for Who You Become”, saved 20 Aug',
  )
  assert.equal(why('Umrah tips', at(2025, 11, 3)), 'Like “Umrah tips”, saved 3 Nov 2025')
})

test('a long title is cut at a word, so the date is never what is lost', () => {
  const line = why('Ten places to eat in Madinah that nobody tells you about before you go', at(2026, 8, 20))
  assert.equal(line, 'Like “Ten places to eat in Madinah that nobody tells…”, saved 20 Aug')
  // One long word has no word to cut at.
  assert.match(why('x'.repeat(200), at(2026, 8, 20)), /^Like “x{24,48}…”, saved 20 Aug$/)
})

test('with no reason left, when it was saved', () => {
  assert.equal(whyNow({ item: { createdAt: at(2025, 6, 10) }, because: null }, NOW), 'Saved in June 2025')
})
