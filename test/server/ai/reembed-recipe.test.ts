// Tests for the library re-embed: the shared sweep both the model-swap path
// and the boot-time recipe check now run, and the gating that decides whether
// the boot check fires at all.
//
// Two things invalidate every vector in the library: swapping the embedding
// model, and changing the recipe — the task prefixes, or which note fields
// feed the input. Before this, only the first had a trigger, and the sweep it
// ran embedded fewer fields than enrichment did, so a model swap quietly
// downgraded the library's own vectors. Both halves are covered here.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { note } from '../../helpers/notes.ts'
import type { NoteRecord } from '../../../apps/server/data/notes.ts'
import type { SettingsPatch } from '../../../apps/server/data/settings.ts'
import type { EmbedOptions } from '../../../apps/server/ai/providers/types.ts'
import type { Role } from '../../../apps/server/ai/roles.ts'
import { RemoteError } from '../../../apps/server/ai/providers/remote-http.ts'

let notes: NoteRecord[] = []
let embedCalls: { text: string; opts: EmbedOptions | undefined }[] = []
let embedImpl = async (text: string) => [text.length]
let enabledImpl = (): Record<Role, boolean> => ({ llm: true, embed: true, vision: true })
let storedRecipe: string | null = null
let savedPatches: SettingsPatch[] = []
let flushes = 0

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
    count: () => notes.length,
    updateNote: async (id: string, patch: Partial<NoteRecord>) => {
      const n = notes.find(x => x.id === id)
      if (n) Object.assign(n, patch)
      return n
    },
    flush: async () => {
      flushes++
    },
  },
})
mock.module('../../../apps/server/data/tags.ts', { namedExports: { ...realTags, buildVocabulary: () => [] } })
// reembedAll also reseeds the tag registry. The real module is bound to the
// real AI facade and the on-disk database, so both halves are stubbed here;
// the registry re-embed is covered end to end in settings-route-mixed.test.ts.
mock.module('../../../apps/server/data/tagvocab.ts', {
  namedExports: {
    ...realTagvocab,
    canonicalize: async (t: string[]) => t,
    clearAll: async () => 0,
    rebuildFromNotes: async () => {},
  },
})
mock.module('../../../apps/server/ai/index.ts', {
  namedExports: {
    roleEnabled: (role: Role) => enabledImpl()[role],
    ...realNormalise,
    classify: async () => ({ type: 'link', category: 'General', title: 'T', summary: 'S', tags: [] }),
    embedText: async (text: string, opts?: EmbedOptions) => {
      embedCalls.push({ text, opts })
      return embedImpl(text)
    },
  },
})
mock.module('../../../apps/server/data/collections.ts', {
  namedExports: { ...realCollections, autoAdd: async () => {} },
})
mock.module('../../../apps/server/data/settings.ts', {
  namedExports: {
    ...realSettings,
    getEmbedRecipe: () => storedRecipe,
    save: async (patch: SettingsPatch) => {
      savedPatches.push(patch)
      if (patch.embedRecipe !== undefined) storedRecipe = patch.embedRecipe
      return {}
    },
  },
})

const enrich = await import('../../../apps/server/ai/enrich.ts')
const reembed = await import('../../../apps/server/ai/reembed.ts')
const { EMBED_RECIPE } = await import('../../../apps/server/ai/prompts.ts')

function reset(list: NoteRecord[] = []) {
  notes = list.map(n => ({ ...n }))
  embedCalls = []
  savedPatches = []
  flushes = 0
  storedRecipe = null
  embedImpl = async (text: string) => [text.length]
  enabledImpl = () => ({ llm: true, embed: true, vision: true })
}

// A saved reel: everything worth embedding lives in fields the old inlined
// sweep did not read.
const REEL: NoteRecord = {
  ...note({
    id: 'r1',
    title: 'Brown butter pasta',
    summary: 'A ten minute recipe.',
    content: 'https://www.instagram.com/reel/ABC/',
    url: 'https://www.instagram.com/reel/ABC/',
    siteTitle: 'chefsteps',
    siteDesc: 'Three ingredients and ten minutes. #pasta',
    tags: ['pasta', 'brownbutter'],
  }),
  article: 'A longer transcript of the video.',
  thumbDescription: 'Overlay text reads 3 INGREDIENT PASTA.',
}

test('embedBodyFor reads every field enrichment embeds, not the short legacy list', () => {
  const body = reembed.embedBodyFor(REEL)
  for (const field of [
    'Brown butter pasta',
    'ten minute recipe',
    'chefsteps',
    'Three ingredients',
    'longer transcript',
    '3 INGREDIENT PASTA',
    'pasta brownbutter',
  ]) {
    assert.ok(
      body.includes(field),
      `missing "${field}" — a re-embed must not produce a weaker vector than the original enrichment did`,
    )
  }
})

// enrichNote's embedInput appends mindNote; leaving it out here meant a model
// swap or recipe bump re-embedded every imported note without its annotation.
test('embedBodyFor ends with the mind note, and a note without one is unchanged', () => {
  assert.equal(
    reembed.embedBodyFor({ ...REEL, mindNote: 'remember the figs' }),
    `${reembed.embedBodyFor(REEL)}\nremember the figs`,
  )
  assert.ok(!reembed.embedBodyFor(REEL).includes('undefined'))
})

test('reembedAll embeds every note once, writes once, and records the new recipe', async () => {
  reset([REEL, { ...REEL, id: 'r2' }, { ...REEL, id: 'r3' }])
  const n = await reembed.reembedAll('test')

  assert.equal(n, 3)
  assert.equal(embedCalls.length, 3)
  assert.match(embedCalls[0].text, /3 INGREDIENT PASTA/)
  assert.equal(flushes, 1, 'one batched transaction for the whole library, not one write per note')
  assert.equal(storedRecipe, EMBED_RECIPE)
  assert.ok(notes.every(x => Array.isArray(x.embedding)))
})

test('reembedAll survives one unembeddable note rather than abandoning the rest of the library', async () => {
  reset([REEL, { ...REEL, id: 'r2' }, { ...REEL, id: 'r3' }])
  embedImpl = async (text: string) => {
    if (embedCalls.length === 2) throw new RemoteError('bad_request', 'rejected', { transient: false })
    return [text.length]
  }

  await reembed.reembedAll('test')
  assert.equal(embedCalls.length, 3, 'the sweep kept going')
  assert.equal(notes.filter(x => Array.isArray(x.embedding)).length, 2)
  assert.equal(storedRecipe, EMBED_RECIPE)
})

test('reembedAll skips a note with no embeddable text at all', async () => {
  reset([note({ id: 'empty' })])
  await reembed.reembedAll('test')
  assert.equal(embedCalls.length, 0)
})

test('queueRecipeReembed fires exactly once when the stored recipe is stale, then stays quiet', async () => {
  reset([REEL, { ...REEL, id: 'r2' }])
  storedRecipe = 'v1-something-older'

  assert.equal(reembed.queueRecipeReembed(), true)
  await enrich.queueJob(() => {}) // drain
  assert.equal(embedCalls.length, 2)
  assert.equal(storedRecipe, EMBED_RECIPE)

  // Next boot: the marker now matches, so nothing is queued.
  assert.equal(reembed.queueRecipeReembed(), false)
  await enrich.queueJob(() => {})
  assert.equal(embedCalls.length, 2)
})

test('a library that predates the marker entirely (null) is treated as stale and re-embedded', async () => {
  reset([REEL])
  storedRecipe = null
  assert.equal(reembed.queueRecipeReembed(), true)
  await enrich.queueJob(() => {})
  assert.equal(embedCalls.length, 1)
})

test('with the embed role off, nothing is queued AND the marker is left stale so the sweep still runs later', async () => {
  reset([REEL])
  storedRecipe = 'v1-older'
  enabledImpl = () => ({ llm: false, embed: false, vision: false })

  assert.equal(reembed.queueRecipeReembed(), false)
  await enrich.queueJob(() => {})
  assert.equal(embedCalls.length, 0)
  assert.equal(storedRecipe, 'v1-older', 'recording the new recipe here would strand the library forever')

  // Role switched back on: the stale marker means the sweep is still owed.
  enabledImpl = () => ({ llm: true, embed: true, vision: true })
  assert.equal(reembed.queueRecipeReembed(), true)
})

test('an empty library records the recipe without queueing a sweep over nothing', async () => {
  reset([])
  storedRecipe = 'v1-older'
  assert.equal(reembed.queueRecipeReembed(), false)
  await enrich.queueJob(() => {})
  assert.equal(embedCalls.length, 0)
  assert.equal(storedRecipe, EMBED_RECIPE, 'a fresh install must not be told it owes a re-embed on every boot')
})

test('notes enriched normally record the recipe they were embedded under', async () => {
  // Metadata already fetched, so enrichNote reuses it instead of going to the
  // network — this file mocks no fetcher.
  reset([{ ...note({ id: 'n1', content: 'https://example.com/a', metaFetched: true, siteTitle: 'A' }), ai: {} }])
  await enrich.queueEnrich('n1', 'https://example.com/a')
  assert.ok(notes[0].ai)
  assert.equal(notes[0].ai.embed, true)
  assert.equal(notes[0].ai.embedRecipe, EMBED_RECIPE)
})

test('a re-embed is recorded as reembed whichever caller started it', async () => {
  const { _resetDb, getDb } = await import('../../../apps/server/data/db.ts')
  const { startUsageLog, recordUsage } = await import('../../../apps/server/ai/usage.ts')
  _resetDb()
  await startUsageLog()
  reset([REEL])
  embedImpl = async (text: string) => {
    await recordUsage({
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
    return [text.length]
  }
  await reembed.reembedAll('test')
  const db = await getDb()
  assert.equal(db.prepare('SELECT triggered_by FROM ai_usage').get()?.triggered_by, 'reembed')
})
