// The ai_usage table: what each model call cost, summed for Settings.
//
// Sums must keep "not reported" apart from zero. llama.cpp and some Ollama
// builds send no usage block, and only OpenRouter reports a dollar cost, so
// a panel that turned every missing value into 0 would show a partial bill
// as the whole one.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'
import { insertUsage, summariseUsage, pruneUsage } from '../../../../apps/server/core/db/usage.ts'
import type { UsageRow } from '../../../../apps/server/core/db/usage.ts'

let u = ''

const row = (over: Partial<UsageRow> = {}): UsageRow => ({
  at: 1_000,
  step: 'classify',
  trigger: 'save',
  provider: 'remote',
  model: 'gpt-4o-mini',
  ok: true,
  status: 200,
  inputTokens: 600,
  outputTokens: 120,
  cachedTokens: 0,
  reasoningTokens: 0,
  costUsd: null,
  ms: 900,
  ...over,
})

beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

test('rows are grouped by step and by trigger, slowest first', () => {
  insertUsage(u, row({ step: 'classify', trigger: 'save', ms: 900 }))
  insertUsage(u, row({ step: 'classify', trigger: 'import', ms: 1_100 }))
  insertUsage(u, row({ step: 'vision', trigger: 'import', ms: 5_000 }))
  const s = summariseUsage(u, 0)
  assert.equal(s.totals.calls, 3)
  assert.deepEqual(
    s.byStep.map(g => [g.key, g.calls, g.ms]),
    [
      ['vision', 1, 5_000],
      ['classify', 2, 2_000],
    ],
  )
  assert.deepEqual(
    s.byTrigger.map(g => [g.key, g.calls]),
    [
      ['import', 2],
      ['save', 1],
    ],
  )
})

test('a sum with nothing reported is null, not 0', () => {
  insertUsage(u, row({ provider: 'local', inputTokens: null, outputTokens: null, costUsd: null, status: null }))
  const s = summariseUsage(u, 0)
  assert.equal(s.totals.inputTokens, null)
  assert.equal(s.totals.costUsd, null)
  assert.equal(s.totals.costUnknownCalls, 0, 'a local call has no price to be missing')
})

test('reported costs are summed, and successful remote calls without one are counted', () => {
  insertUsage(u, row({ costUsd: 0.0004 }))
  insertUsage(u, row({ costUsd: null }))
  insertUsage(u, row({ ok: false, status: 429, costUsd: null, inputTokens: null, outputTokens: null }))
  const s = summariseUsage(u, 0)
  assert.equal(s.totals.costUsd, 0.0004)
  assert.equal(s.totals.costUnknownCalls, 1, 'the failed attempt is not an unpriced call')
  assert.equal(s.totals.failed, 1)
})

test('only rows since the cut-off are summed', () => {
  insertUsage(u, row({ at: 100 }))
  insertUsage(u, row({ at: 5_000 }))
  assert.equal(summariseUsage(u, 1_000).totals.calls, 1)
})

test('an empty table sums to zero calls and no groups', () => {
  const s = summariseUsage(u, 0)
  assert.equal(s.totals.calls, 0)
  assert.equal(s.totals.ms, 0)
  assert.deepEqual(s.byStep, [])
})

test('prune deletes rows older than the cut-off and keeps the rest', () => {
  insertUsage(u, row({ at: 100 }))
  insertUsage(u, row({ at: 5_000 }))
  pruneUsage(1_000)
  assert.deepEqual(
    db()
      .prepare('SELECT at FROM ai_usage')
      .all()
      .map(r => r.at),
    [5_000],
  )
})

test('another user’s calls are not in the sum', () => {
  insertUsage('other', row())
  assert.equal(summariseUsage(u, 0).totals.calls, 0)
})
