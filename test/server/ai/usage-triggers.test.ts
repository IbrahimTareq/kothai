// What set a model call off is recorded with it: a question is labelled where
// its route is registered (router.ts), background work by its job.
import { test, mock, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const CALL = {
  provider: 'remote' as const,
  model: 'm',
  ok: true,
  status: 200,
  inputTokens: null,
  outputTokens: null,
  cachedTokens: null,
  reasoningTokens: null,
  costUsd: null,
  ms: 1,
}

const { recordUsage, startUsageLog } = await import('../../../apps/server/ai/usage.ts')
// Each mocked handler records one row and answers, as the real handler's
// queued model work would.
const recorded = async (res: import('node:http').ServerResponse) => {
  recordUsage(CALL)
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{}')
}

const realAsk = await import('../../../apps/server/routes/ask.ts')
mock.module('../../../apps/server/routes/ask.ts', {
  namedExports: { ...realAsk, handleAsk: (_req: unknown, res: import('node:http').ServerResponse) => recorded(res) },
})
const realItems = await import('../../../apps/server/routes/items.ts')
mock.module('../../../apps/server/routes/items.ts', {
  namedExports: {
    ...realItems,
    handleSimilar: (_userId: unknown, res: import('node:http').ServerResponse) => recorded(res),
  },
})
const realMcp = await import('../../../apps/server/routes/mcp.ts')
mock.module('../../../apps/server/routes/mcp.ts', {
  namedExports: {
    ...realMcp,
    handleMcp: (_userId: unknown, _req: unknown, res: import('node:http').ServerResponse) => recorded(res),
  },
})
const { _useMemoryDb, db, ownerId } = await import('../../../apps/server/core/db/open.ts')
const { createServer } = await import('../../../apps/server/router.ts')
// Signed in, as every request past the gate must be.
const { fetchSignedIn: fetch } = await import('../../helpers/call.ts')
const { listenOnLoopback } = await import('../../helpers/http.ts')
const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => server.close())

async function lastTrigger() {
  const row = db().prepare('SELECT triggered_by FROM ai_usage ORDER BY id DESC LIMIT 1').get()
  return row?.triggered_by
}

beforeEach(async () => {
  _useMemoryDb()
  startUsageLog()
})

test('a question is recorded as ask', async () => {
  await fetch(`${BASE}/api/v1/ask`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
  assert.equal(await lastTrigger(), 'ask')
})

// It embeds the search, and was counted under Other.
test('a search’s meaning is recorded as search, and Settings names it', async () => {
  await fetch(`${BASE}/api/v1/items/similar?q=pasta`)
  assert.equal(await lastTrigger(), 'search')
  const settings = readFileSync(
    new URL('../../../apps/web/components/settings/AiActivity.tsx', import.meta.url),
    'utf8',
  )
  assert.match(settings, /\n {2}search: '[A-Z]/)
})

// A step with no label shows in Usage as the raw word: `extract` did.
test('Settings names every step a model call is recorded under', () => {
  const src = (p: string) => readFileSync(new URL(`../../../apps/${p}`, import.meta.url), 'utf8')
  const steps = [...src('server/ai/index.ts').matchAll(/withStep\('([\w-]+)'/g)].map(m => m[1])
  assert.ok(steps.includes('extract'))
  const table = src('web/components/settings/AiActivity.tsx').split('const STEPS')[1].split('\n}')[0]
  for (const step of steps) assert.match(table, new RegExp(`\n {2}'?${step}'?: '[A-Z]`), step)
})

// An assistant's search embeds the query and re-ranks, and was counted under
// no trigger at all.
test('an assistant’s search is recorded as search, at either address', async () => {
  for (const path of ['/mcp', '/mcp/sometoken']) {
    _useMemoryDb()
    await fetch(`${BASE}${path}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
    assert.equal(await lastTrigger(), 'search', path)
  }
})

test('a job’s model calls are recorded under what set the job off, however much later it runs', async () => {
  const { addItem } = await import('../../../apps/server/core/db/items.ts')
  const { finish, queue } = await import('../../../apps/server/core/db/jobs.ts')
  const { settled, startJobs, stopJobs } = await import('../../../apps/server/core/jobs.ts')
  const u = ownerId()
  const run = async (job: import('../../../apps/server/core/db/jobs.ts').Job) => {
    await new Promise(r => setTimeout(r, 5))
    recordUsage(CALL)
    finish(job, () => {})
  }
  const wait = (['import', 'save', 'retag'] as const).map(reason => {
    const { id } = addItem(u, { type: 'link', url: `https://x/${reason}`, title: '' })
    queue(u, id, 'label', { priority: 10, reason })
    return settled(id, 'label')
  })
  const [fetch, image, extract, label, sort, index, read, points, transcribe] = Array(9).fill(run)
  startJobs({ fetch, image, extract, label, sort, index, read, points, transcribe })
  await Promise.all(wait)
  await stopJobs()
  const rows = db().prepare('SELECT triggered_by FROM ai_usage ORDER BY triggered_by').all()
  assert.deepEqual(
    rows.map(r => r.triggered_by),
    ['import', 'retag', 'save'],
  )
})
