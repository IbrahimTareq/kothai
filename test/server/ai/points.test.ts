// What a model's answer is read as, when asked for a text's key points.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePoints } from '../../../apps/server/ai/points.ts'

test('parsePoints keeps 3 to 5 plain lines', () => {
  const raw =
    '<think>\n- not this\n</think>\n- Tides follow the moon.\n\n2. Salt lowers the freezing point.\n* Bread rises twice.\n• 1.5 million ferries sailed in 2024.\n5) Figs need sun.\n- A sixth.'
  assert.deepEqual(parsePoints(raw), [
    'Tides follow the moon.',
    'Salt lowers the freezing point.',
    'Bread rises twice.',
    '1.5 million ferries sailed in 2024.',
    'Figs need sun.',
  ])
  assert.deepEqual(parsePoints('One.\nTwo.\nThree.'), ['One.', 'Two.', 'Three.'])
})

test('fewer than 3 points is none', () => {
  assert.deepEqual(parsePoints('- One.\n- Two.\n\n- \n'), [])
  assert.deepEqual(parsePoints('<think>One.\nTwo.\nThree.'), [])
  assert.deepEqual(parsePoints(''), [])
})
