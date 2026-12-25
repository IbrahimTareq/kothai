// /api/v1/jobs, re-tagging and the slides request: background work as a
// person asks for it and sees it.
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { mockReq, mockRes } from '../../helpers/http.ts'
import { add, calls, get, jobsLeft, model, NOTHING, reset, u, web, work } from '../../helpers/work.ts'
import { getItem, patchItem } from '../../../apps/server/core/db/items.ts'
import * as jobs from '../../../apps/server/core/db/jobs.ts'
import { insertUsage } from '../../../apps/server/core/db/usage.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { stopJobs } from '../../../apps/server/core/jobs.ts'
import * as ai from '../../../apps/server/ai/index.ts'
import { provider } from '../../helpers/providers.ts'
import { YtDlpFailed } from '../../../apps/server/lib/ytdlp.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

const { handleJobs, handleReadSaved, handlePrioritize, handleRelabelAll, handleRetryFailed } = await import(
  '../../../apps/server/routes/jobs.ts'
)
const { handleItemSlides, handleRelabelItem } = await import('../../../apps/server/routes/items.ts')
const { startWork } = await import('../../../apps/server/understand/index.ts')

beforeEach(reset)
after(stopJobs)

function call(handler: (userId: string, res: import('node:http').ServerResponse) => unknown) {
  const { res, sent } = mockRes()
  handler(me(), res)
  return { code: sent.code, ...sent.json() } as Record<string, unknown>
}
const IG = 'https://www.instagram.com/p/AAA/'
const DONE = { fetchedAt: 'x', labelledAt: 'x' }
const queued = () =>
  db()
    .prepare('SELECT item_id, kind, reason FROM jobs ORDER BY id')
    .all()
    .map(r => `${r.item_id} ${r.kind} ${r.reason}`)

test('the backlog counts what a model has not read, and leaves out what is under way', () => {
  add({ id: 'done', ...DONE })
  add({ id: 'unread', url: 'https://x/1', fetchedAt: 'x' })
  add({ id: 'bare', url: IG, fetchedAt: 'x' }) // nothing to read
  const { id } = add({ id: 'busy', url: 'https://x/2' })
  jobs.queue(u, id, 'fetch', { priority: 10, reason: 'import' })
  assert.deepEqual(call(handleJobs), {
    code: 200,
    count: 1,
    estimate: { costUsd: null, minutes: null },
    waiting: 1,
    running: 0,
    failed: 0,
    old: 3, // but the one on its way
    oldEstimate: { costUsd: null, minutes: null },
  })
  model.on = { llm: false, embed: true, vision: false, speech: false }
  assert.equal(call(handleJobs).count, 0, 'with no model to read them, nothing is owed')
})

test('the estimate comes from what this model’s calls have cost here', () => {
  settings.save(u, { models: { llm: 'm' } })
  for (let i = 0; i < 100; i++) add({ url: `https://x/${i}`, fetchedAt: 'x' })
  const row = {
    at: 1,
    step: 'classify',
    trigger: 'save',
    provider: 'remote' as const,
    ok: true,
    status: 200,
    ms: 6_000,
  }
  const none = { inputTokens: null, outputTokens: null, cachedTokens: null, reasoningTokens: null }
  insertUsage(u, { ...row, ...none, model: 'm', costUsd: 0.01 })
  insertUsage(u, { ...row, ...none, model: 'other', costUsd: 5 })
  const { estimate } = call(handleJobs) as { estimate: { costUsd: number; minutes: number } }
  assert.equal(Math.round(estimate.costUsd * 100), 100)
  assert.equal(estimate.minutes, 3, '100 calls of 6 seconds, four at a time')
})

test('reading the backlog waits for the yes, then labels what was unread', async () => {
  const { id } = add({ title: 'Saved long ago', fetchedAt: 'x' })
  await work()
  assert.equal(calls.classify.length, 0)
  const answer = call(handleReadSaved)
  assert.deepEqual([answer.code, answer.ok, answer.queued], [200, true, 1])
  assert.ok('estimate' in answer)
  await work()
  assert.equal(get(id).title, 'Labelled title')
  assert.equal(call(handleJobs).count, 0)
})

test('a provider that cannot be reached is not handed the library', async () => {
  add({ fetchedAt: 'x' })
  ai._reset()
  await ai.initProvider({}, { load: () => provider({ available: () => false, roleEnabled: () => true }) })
  for (const handler of [handleReadSaved, handleRelabelAll]) {
    const { res, sent } = mockRes()
    handler(me(), res)
    assert.deepEqual([sent.code, sent.json().code], [503, 'provider_unavailable'])
  }
  assert.deepEqual(queued(), [])
})

test('re-tag everything needs the language model', () => {
  model.on.llm = false
  add()
  const { res, sent } = mockRes()
  handleRelabelAll(me(), res)
  assert.equal(sent.code, 409)
  assert.equal(sent.json().code, 'llm_off')
  assert.deepEqual(queued(), [])
})

test('re-tag everything labels again what was labelled, and keeps tags a person chose', async () => {
  const { id: plain } = add({ url: 'https://x/1', ...DONE, tags: ['old'] })
  const { id: edited } = add({ url: 'https://x/2', ...DONE, tags: ['mine'], tagsEdited: true })
  add({ url: IG, ...DONE, tags: ['instagram'] }) // no caption: still nothing to label it from
  assert.equal(call(handleRelabelAll).queued, 2)
  assert.equal(get(plain).pending, true)
  await work()
  assert.deepEqual([get(plain).tags, get(edited).tags], [['topic'], ['mine']])
  assert.deepEqual([get(plain).title, get(edited).title], ['Labelled title', 'Labelled title'])
})

test('re-tagging one item replaces its tags, chosen or not', async () => {
  const { id } = add({ ...DONE, account: 'natgeo', tags: ['mine'], tagsEdited: true })
  const { res, sent } = mockRes()
  handleRelabelItem(me(), res, id)
  assert.equal(sent.code, 200)
  const note = sent.json().item as Record<string, unknown>
  assert.deepEqual([note.id, note.pending], [id, true])
  await work()
  assert.deepEqual(get(id).tags, ['@natgeo', 'topic'])
})

test('re-tagging an item that does not exist is 404', () => {
  const { res, sent } = mockRes()
  handleRelabelItem(me(), res, 'nope')
  assert.equal(sent.code, 404)
  assert.equal(sent.json().error, 'item not found')
})

test('what failed is counted, and can be tried again', async () => {
  web.page = async () => Promise.reject(Object.assign(new Error('HTTP 404'), { status: 404 }))
  const { id } = add()
  jobs.queue(u, id, 'fetch', { priority: 30, reason: 'save' })
  await work()
  assert.equal(call(handleJobs).failed, 1)
  web.page = async () => ({ siteTitle: 'Back', siteText: null, siteName: null, thumb: null })
  assert.deepEqual(call(handleRetryFailed), { code: 200, ok: true, retried: 1 })
  await work()
  assert.equal(get(id).siteTitle, 'Back')
  assert.equal(call(handleJobs).failed, 0)
})

test('prioritize promotes the fetches of what is on screen, at most 200 at a time', async () => {
  const ids = Array.from({ length: 201 }, (_, i) => add({ url: `https://www.instagram.com/p/${i}/` }).id)
  for (const id of ids) jobs.queue(u, id, 'fetch', { priority: 10, reason: 'import' })
  const ask = async (body: unknown) => {
    const { res, sent } = mockRes()
    await handlePrioritize(me(), mockReq({ method: 'POST', body: JSON.stringify(body) }), res)
    return sent.json()
  }
  await assert.rejects(ask({ ids: 'nope' }), { code: 'invalid_input' })
  assert.deepEqual(await ask({ ids: [ids[200], 'unknown'] }), { promoted: 1 })
  assert.equal(jobs.claim('instagram', Date.now())?.itemId, ids[200])
  assert.deepEqual(await ask({ ids: ids.slice(0, 201) }), { promoted: 200 })
})

test('opening an Instagram post fetches its slides once, and waits for them', async () => {
  let fetches = 0
  web.page = async () => {
    fetches++
    return { ...NOTHING, slides: ['a-0.jpg', 'a-1.jpg'] }
  }
  startWork()
  const { id } = add({ url: IG, ...DONE })
  const open = async (which: string) => {
    const { res, sent } = mockRes()
    await handleItemSlides(me(), res, which)
    return sent
  }
  for (let i = 0; i < 2; i++)
    assert.equal((((await open(id)).json().item as Record<string, unknown>).slides as string[]).length, 2)
  assert.deepEqual(
    get(id).slides.map(s => s.name),
    ['a-0.jpg', 'a-1.jpg'],
  )
  assert.equal(fetches, 1)
  const { id: page } = add({ url: 'https://example.com/z', ...DONE })
  assert.equal((await open(page)).code, 200)
  assert.equal((await open('nope')).code, 404)
  assert.equal(fetches, 1)
})

test('a post whose slides cannot be fetched still opens, and asks again next time', async () => {
  web.page = async () => Promise.reject(Object.assign(new Error('HTTP 429'), { status: 429 }))
  startWork()
  const { id } = add({ url: IG, ...DONE })
  for (let i = 0; i < 2; i++) {
    const { res, sent } = mockRes()
    await handleItemSlides(me(), res, id)
    assert.equal(sent.code, 200)
  }
  assert.equal(getItem(u, id)?.slidesCheckedAt, null)
  assert.ok(
    jobsLeft().some(j => j.startsWith('fetch waiting')),
    'tried again later',
  )
})

// Old libraries are full of deleted and private posts, and each open of one
// ran yt-dlp again, behind the 15 s Instagram gap, for the same answer.
test('a post that is gone for good is asked for once, however often it is opened', async () => {
  let fetches = 0
  web.page = async () => {
    fetches++
    throw new YtDlpFailed('gone')
  }
  startWork()
  const { id } = add({ url: IG, ...DONE })
  for (let i = 0; i < 2; i++) {
    const { res, sent } = mockRes()
    await handleItemSlides(me(), res, id)
    assert.equal(sent.code, 200)
  }
  assert.equal(fetches, 1)
})

// Not gone: blocked, timed out, or Instagram answering empty may all pass.
test('a post that may come back is not marked checked', async () => {
  for (const reason of ['blocked', 'timeout', 'stale', 'failed'] as const) {
    web.page = async () => {
      throw new YtDlpFailed(reason)
    }
    const { id } = add({ url: IG, ...DONE })
    jobs.queue(u, id, 'fetch', { priority: 10, reason: 'boot' })
    await work()
    assert.equal(getItem(u, id)?.slidesCheckedAt, null, reason)
  }
})

// Opening a card must not start paid work on a library that was never labelled.
test('opening an old post labels nothing', async () => {
  web.page = async () => ({ ...NOTHING, siteText: 'a caption to label it from', slides: [] })
  const { id } = add({ url: IG, fetchedAt: 'x' })
  startWork()
  await handleItemSlides(me(), mockRes().res, id)
  // What the fetch queued runs to its end before anything is counted.
  await stopJobs()
  await work()
  assert.equal(calls.classify.length, 0)
  assert.deepEqual(jobsLeft(), [])
})

// No runner is started: an open that queued anything would never be answered.
test('opening a checked post queues nothing', async () => {
  const { id } = add({ url: IG, fetchedAt: 'x' })
  patchItem(u, id, { slidesCheckedAt: 'x' })
  const { res, sent } = mockRes()
  await handleItemSlides(me(), res, id)
  assert.equal(sent.code, 200)
  assert.deepEqual(jobsLeft(), [])
})
