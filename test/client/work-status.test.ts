import test from 'node:test'
import assert from 'node:assert/strict'
import { workStatus } from '../../apps/web/domain/workStatus.ts'

const IDLE = { count: 0, waiting: 0, running: 0, failed: 0, estimate: { costUsd: null, minutes: null } }

test('says what is left, what failed, and what was never read', () => {
  assert.equal(workStatus(IDLE), 'Everything is up to date.')
  assert.equal(workStatus({ ...IDLE, waiting: 11, running: 1 }), 'Working: 12 left.')
  assert.equal(workStatus({ ...IDLE, failed: 1 }), '1 failed.')
  assert.equal(workStatus({ ...IDLE, waiting: 2, failed: 3 }), 'Working: 2 left. 3 failed.')
})

test('reading what was saved before says how many, and what it takes when that is known', () => {
  const ask = { ...IDLE, count: 1885 }
  assert.equal(workStatus(ask), 'Your AI models have not read 1,885 saved items yet.')
  assert.equal(
    workStatus({ ...ask, estimate: { costUsd: 1.304, minutes: 42 } }),
    'Your AI models have not read 1,885 saved items yet. Reading them takes about 42 minutes and costs about $1.30.',
  )
  assert.equal(
    workStatus({ ...ask, count: 1, estimate: { costUsd: null, minutes: 1 } }),
    'Your AI models have not read 1 saved item yet. Reading it takes about 1 minute.',
  )
  assert.equal(
    workStatus({ ...ask, estimate: { costUsd: 0.002, minutes: 180 } }),
    'Your AI models have not read 1,885 saved items yet. Reading them takes about 3 hours and costs less than $0.01.',
  )
})
