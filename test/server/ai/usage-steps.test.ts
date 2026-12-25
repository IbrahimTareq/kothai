// Each facade method labels its calls with their step (apps/server/ai/index.ts),
// and tag matching keeps its own label through the facade (understand/tag-match.ts).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db } from '../../../apps/server/core/db/open.ts'
import { startUsageLog, recordUsage } from '../../../apps/server/ai/usage.ts'
import {
  _reset,
  initProvider,
  classify,
  embedText,
  describeImage,
  answerStream,
  plan,
  rerank,
  sorting,
  transcribe,
} from '../../../apps/server/ai/index.ts'
import { matchTags } from '../../../apps/server/understand/tag-match.ts'
import { provider } from '../../helpers/providers.ts'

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
// A provider whose every call records a row, the way the real ones do on
// the wire. The step on the row is whatever the facade wrapped the call in.
const recording = provider({
  available: () => true,
  roleEnabled: () => true,
  classify: async () => {
    recordUsage(CALL)
    return { type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] }
  },
  embedText: async () => {
    recordUsage(CALL)
    return [1, 0]
  },
  describeImage: async () => {
    recordUsage(CALL)
    return 'a frame'
  },
  answer: async () => {
    recordUsage(CALL)
    return 'an answer'
  },
  rerank: async () => {
    recordUsage(CALL)
    return []
  },
  plan: async () => {
    recordUsage(CALL)
    return null
  },
  pickSpaces: async () => {
    recordUsage(CALL)
    return null
  },
  sortSaves: async () => {
    recordUsage(CALL)
    return null
  },
  transcribe: async () => {
    recordUsage(CALL)
    return 'words'
  },
})

async function steps() {
  return db()
    .prepare('SELECT step FROM ai_usage ORDER BY id')
    .all()
    .map(r => r.step)
}

beforeEach(async () => {
  _useMemoryDb()
  startUsageLog()
  _reset()
  await initProvider({}, { load: () => recording })
})

test('each facade method records under its own step', async () => {
  await classify({ text: 'x', now: 'now' })
  await embedText('x')
  await describeImage({ absPath: '/tmp/x.jpg' })
  await answerStream({ question: 'q', contextNotes: [] })
  await rerank('q', [])
  await plan('q', [], [])
  await sorting.pickSpaces({ total: 0, topics: [], tags: [], titles: [], have: [] })
  await sorting.sortSaves([], [])
  await transcribe({ file: '/tmp/x.mp3', seconds: 1 })
  assert.deepEqual(await steps(), [
    'classify',
    'embed',
    'vision',
    'answer',
    'rerank',
    'plan',
    'sort',
    'sort',
    'transcribe',
  ])
})

test("tag matching's embeds are tag-embed, not plain embed", async () => {
  await matchTags('u', 'm', ['brand-new-tag'])
  assert.deepEqual(await steps(), ['tag-embed'])
})
