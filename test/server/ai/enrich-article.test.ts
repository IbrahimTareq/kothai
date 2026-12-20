// Proves the extracted article reaches BOTH consumers: the classify/embed
// input string, and the persisted note. Both are one-line list edits in
// enrich.ts that fail silently if dropped, so they get a behavioural test
// rather than relying on the meta.ts unit tests alone.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { note } from '../../helpers/notes.ts'
import type { NoteRecord } from '../../../apps/server/data/notes.ts'
import type { LinkMeta } from '../../../apps/server/links/meta.ts'
import type { Role } from '../../../apps/server/ai/roles.ts'
import type { ClassifyArgs } from '../../../apps/server/ai/providers/types.ts'

const URL_ = 'https://example.com/bread'
const ARTICLE = 'Autolyse is the resting period after flour and water are first combined.'

let notes: NoteRecord[] = []
let classifyCalls: string[] = []
let embedCalls: string[] = []

const realMeta = await import('../../../apps/server/links/meta.ts')
const realStore = await import('../../../apps/server/data/notes.ts')
const realTags = await import('../../../apps/server/data/tags.ts')
const realTagvocab = await import('../../../apps/server/data/tagvocab.ts')
const realNormalise = await import('../../../apps/server/ai/normalise.ts')
const realCollections = await import('../../../apps/server/data/collections.ts')
const realSettings = await import('../../../apps/server/data/settings.ts')

mock.module('../../../apps/server/links/meta.ts', {
  namedExports: {
    ...realMeta,
    fetchLinkMeta: async (): Promise<LinkMeta> => ({
      siteTitle: 'A Baking Post',
      siteDesc: 'Some thoughts on baking',
      siteName: 'Example',
      thumb: null,
      article: ARTICLE,
    }),
  },
})
mock.module('../../../apps/server/data/notes.ts', {
  namedExports: {
    ...realStore,
    allNotes: () => notes,
    getNote: (id: string) => notes.find(n => n.id === id) ?? null,
    updateNote: async (id: string, patch: Partial<NoteRecord>) => {
      const n = notes.find(x => x.id === id)
      if (n) Object.assign(n, patch) // mirrors real updateNote's shallow merge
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
    classify: async (args: ClassifyArgs) => {
      classifyCalls.push(args.text)
      return { type: 'link', category: 'General', title: 'T', summary: 'S', tags: [] }
    },
    embedText: async (text: string) => {
      embedCalls.push(text)
      return [0, 0, 0]
    },
  },
})
mock.module('../../../apps/server/data/collections.ts', {
  namedExports: { ...realCollections, autoAdd: async () => {} },
})
mock.module('../../../apps/server/data/settings.ts', {
  namedExports: {
    ...realSettings,
  },
})

const enrich = await import('../../../apps/server/ai/enrich.ts')

test('extracted article reaches classify, embed and the stored note', async () => {
  notes = [{ ...note({ id: 'n1', content: URL_, url: URL_, type: 'link' }), ai: {} }]
  classifyCalls = []
  embedCalls = []

  await enrich.queueEnrich('n1', URL_)

  assert.match(classifyCalls[0], /Autolyse is the resting period/, 'article missing from classify input')
  assert.match(embedCalls[0], /Autolyse is the resting period/, 'article missing from embed input')
  const stored = notes.find(n => n.id === 'n1')
  assert.ok(stored)
  assert.equal(stored.article, ARTICLE, 'article was not persisted onto the note')
})

test('a mind note reaches the embed input', async () => {
  notes = [{ ...note({ id: 'n2', content: URL_, url: URL_, type: 'link' }), mindNote: 'remember the figs', ai: {} }]
  embedCalls = []

  await enrich.queueEnrich('n2', URL_)

  assert.match(embedCalls[0], /remember the figs/, 'mindNote missing from embed input')
})
