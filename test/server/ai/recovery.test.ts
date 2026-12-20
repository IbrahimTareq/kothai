// Tests for apps/server/ai/recovery.ts — the re-run queued when the inference
// endpoint's circuit closes again after an outage.
//
// A note enriched while the endpoint was down (out of credits, timing out)
// keeps its heuristic title and no embedding, with its classify/embed markers
// unset and `pending` cleared. Nothing at boot or afterwards looked at it
// again: only the Settings backlog button would, and only if the user noticed
// the count.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { note } from '../../helpers/notes.ts'
import type { NoteRecord } from '../../../apps/server/data/notes.ts'
import type { Role } from '../../../apps/server/ai/roles.ts'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Before any server module loads: config.ts freezes DATA_DIR at import. The
// recovery handler now asks reembed whether a sweep is owed, which reaches the
// settings store; with no data dir of its own this file opened the checkout's
// real data/kothai.db and reset its settings row.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'kothai-recovery-'))

let notes: NoteRecord[] = []
let classifyCalls = 0
let describeCalls = 0
let writes: string[] = []
// Stands in for the usage row a real classify writes on the wire.
let onClassify = async () => {}

const realStore = await import('../../../apps/server/data/notes.ts')
const realTags = await import('../../../apps/server/data/tags.ts')
const realTagvocab = await import('../../../apps/server/data/tagvocab.ts')
const realNormalise = await import('../../../apps/server/ai/normalise.ts')
const realCollections = await import('../../../apps/server/data/collections.ts')
const realSettings = await import('../../../apps/server/data/settings.ts')

mock.module('../../../apps/server/data/notes.ts', {
  namedExports: {
    ...realStore,
    allNotes: () => notes,
    getNote: (id: string) => notes.find(n => n.id === id) ?? null,
    updateNote: async (id: string, patch: Partial<NoteRecord>) => {
      const n = notes.find(x => x.id === id)
      if (!n) return null
      writes.push(id)
      Object.assign(n, patch)
      return n
    },
  },
})
mock.module('../../../apps/server/data/tags.ts', { namedExports: { ...realTags, buildVocabulary: () => [] } })
mock.module('../../../apps/server/data/tagvocab.ts', {
  namedExports: { ...realTagvocab, canonicalize: async (t: string[]) => t },
})
mock.module('../../../apps/server/ai/index.ts', {
  namedExports: {
    roleEnabled: (role: Role) => ({ llm: true, embed: true, vision: true })[role],
    ...realNormalise,
    classify: async () => {
      classifyCalls++
      await onClassify()
      return { type: 'video', category: 'Real', title: 'A Real Title', summary: 'A summary.', tags: ['fresh'] }
    },
    embedText: async () => [1, 2, 3],
    describeImage: async () => {
      describeCalls++
      return 'a description'
    },
  },
})
mock.module('../../../apps/server/data/collections.ts', {
  namedExports: { ...realCollections, autoAdd: async () => {} },
})
const { EMBED_RECIPE } = await import('../../../apps/server/ai/prompts.ts')
// The markers current, so a recovery here owes no sweep (reembed-provider.test.ts
// covers the one that does), and no write reaches a settings store at all.
mock.module('../../../apps/server/data/settings.ts', {
  namedExports: {
    ...realSettings,
    getEmbedRecipe: () => EMBED_RECIPE,
    getEmbedProvider: () => 'remote',
    save: async () => ({}),
  },
})

// The one seam: the handler recovery.ts registers is captured, and each test
// plays the circuit closing by calling it.
let recover = () => {}
mock.module('../../../apps/server/ai/providers/remote-singleton.ts', {
  namedExports: {
    remoteProvider: {
      onRecover: (fn: () => void) => {
        recover = fn
      },
    },
  },
})

const enrich = await import('../../../apps/server/ai/enrich.ts')
await import('../../../apps/server/ai/recovery.ts')

async function reset(list: NoteRecord[]) {
  await enrich.queueJob(() => {})
  notes = list.map(n => ({ ...n }))
  classifyCalls = 0
  describeCalls = 0
  writes = []
}

// Its enrich pass ran while the endpoint was down: metadata landed, both
// model steps failed, and `pending` was cleared regardless.
const MISSED: NoteRecord = {
  ...note({
    id: 'missed',
    content: 'https://www.tiktok.com/@a/video/1',
    url: 'https://www.tiktok.com/@a/video/1',
    type: 'video',
    title: 'TikTok video',
    siteTitle: 'a caption',
    metaFetched: true,
  }),
  pending: false,
  ai: {},
}

test('a note the outage cost its classify and embed is re-enriched', async () => {
  await reset([MISSED])
  recover()
  await enrich.queueJob(() => {})

  assert.equal(classifyCalls, 1)
  assert.equal(notes[0].title, 'A Real Title')
  assert.equal(notes[0].ai?.embed, true)
})

test('a pending note is left to the pass it is already owed', async () => {
  await reset([{ ...MISSED, pending: true }])
  recover()
  await enrich.queueJob(() => {})
  assert.equal(classifyCalls, 0)
  assert.deepEqual(writes, [])
})

test('a note owed only a thumbnail description is not queued', async () => {
  // One vision pass per note is hours of the single FIFO on a real library —
  // the stall stepsFor's comment refuses to start without being asked.
  await reset([{ ...MISSED, thumb: '/uploads/t.jpg', ai: { classify: true, embed: true } }])
  recover()
  await enrich.queueJob(() => {})
  assert.equal(describeCalls, 0)
  assert.deepEqual(writes, [])
})

test('a second recovery does not queue a note whose first job has not run yet', async () => {
  // A flapping circuit recovers more than once while the first set is still
  // waiting its turn in the FIFO.
  await reset([MISSED])
  recover()
  recover()
  await enrich.queueJob(() => {})
  assert.deepEqual(writes, ['missed'])
})

test('a note the re-run failed again is queued by the next recovery', async () => {
  await reset([MISSED])
  recover()
  await enrich.queueJob(() => {})
  notes[0].ai = {} // the endpoint fell over again before its pass landed
  recover()
  await enrich.queueJob(() => {})
  assert.deepEqual(writes, ['missed', 'missed'])
})

test('the re-run is recorded as recovery, not as whatever queued the note first', async () => {
  const { _resetDb, getDb } = await import('../../../apps/server/data/db.ts')
  const { startUsageLog, recordUsage } = await import('../../../apps/server/ai/usage.ts')
  _resetDb()
  await startUsageLog()
  await reset([MISSED])
  onClassify = () =>
    recordUsage({
      provider: 'remote',
      model: 'm',
      ok: true,
      status: 200,
      inputTokens: null,
      outputTokens: null,
      cachedTokens: null,
      reasoningTokens: null,
      costUsd: null,
      ms: 1,
    })
  recover()
  await enrich.queueJob(() => {})
  onClassify = async () => {}
  const db = await getDb()
  assert.equal(db.prepare('SELECT triggered_by FROM ai_usage').get()?.triggered_by, 'recovery')
})
