// How a model call is labelled and recorded: apps/server/ai/usage.ts.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

let failInsert = false
const realStore = await import('../../../apps/server/core/db/usage.ts')
mock.module('../../../apps/server/core/db/usage.ts', {
  namedExports: {
    ...realStore,
    insertUsage: (u: string, r: Parameters<typeof realStore.insertUsage>[1]) => {
      if (failInsert) throw new Error('database is locked')
      return realStore.insertUsage(u, r)
    },
  },
})

const { _useMemoryDb, db, ownerId } = await import('../../../apps/server/core/db/open.ts')
const usage = await import('../../../apps/server/ai/usage.ts')

const CALL = {
  provider: 'remote' as const,
  model: 'm',
  ok: true,
  status: 200,
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: null,
  reasoningTokens: null,
  costUsd: null,
  ms: 5,
}

async function rows() {
  // node:sqlite hands rows back with a null prototype; spread them so they
  // compare equal to plain object literals.
  return db()
    .prepare('SELECT step, triggered_by AS trigger FROM ai_usage ORDER BY id')
    .all()
    .map(r => ({ ...r }))
}

test('nothing is recorded before the server starts the log', async () => {
  _useMemoryDb()
  usage.recordUsage(CALL)
  assert.deepEqual(await rows(), [])
})

test('a call is recorded under the step and trigger it ran inside', async () => {
  _useMemoryDb()
  usage.startUsageLog()
  await usage.withTrigger('import', () => usage.withStep('classify', () => usage.recordUsage(CALL)))
  assert.deepEqual(await rows(), [{ step: 'classify', trigger: 'import' }])
})

test('an unlabelled call is recorded as other, so a missing label shows', async () => {
  _useMemoryDb()
  usage.startUsageLog()
  usage.recordUsage(CALL)
  assert.deepEqual(await rows(), [{ step: 'other', trigger: 'other' }])
})

test('the outer step wins: tag embeds stay tag-embed through the facade', async () => {
  _useMemoryDb()
  usage.startUsageLog()
  await usage.withStep('tag-embed', () => usage.withStep('embed', () => usage.recordUsage(CALL)))
  assert.deepEqual(await rows(), [{ step: 'tag-embed', trigger: 'other' }])
})

// Node carries an AsyncLocalStorage store into a .then() callback registered
// under it, however much later the chain reaches it. The job runner
// relies on that to keep each job's trigger through everything it awaits. Checked on 22.23.
test('a job queued under a trigger keeps it when the chain runs it later', async () => {
  _useMemoryDb()
  usage.startUsageLog()
  let chain: Promise<unknown> = Promise.resolve()
  const queue = (fn: () => unknown) => (chain = chain.then(fn))
  usage.withTrigger('import', () => queue(() => new Promise(r => setTimeout(r, 20))))
  usage.withTrigger('ask', () => queue(() => usage.recordUsage(CALL)))
  await chain
  assert.deepEqual(await rows(), [{ step: 'other', trigger: 'ask' }])
})

test('a failed write never fails the call, and is logged once', async () => {
  _useMemoryDb()
  usage.startUsageLog()
  const errors = mock.method(console, 'error', () => {})
  failInsert = true
  assert.doesNotThrow(() => usage.recordUsage(CALL))
  assert.doesNotThrow(() => usage.recordUsage(CALL))
  failInsert = false
  assert.equal(errors.mock.callCount(), 1)
  errors.mock.restore()
})

test('starting the log prunes rows older than 90 days', async () => {
  _useMemoryDb()
  const DAY = 86_400_000
  const now = 200 * DAY
  realStore.insertUsage(ownerId(), { at: now - 91 * DAY, step: 's', trigger: 't', ...CALL })
  realStore.insertUsage(ownerId(), { at: now - 89 * DAY, step: 's', trigger: 't', ...CALL })
  usage.startUsageLog(now)
  assert.equal((await rows()).length, 1)
})
