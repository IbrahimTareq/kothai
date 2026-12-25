// What a model makes of the candidates a search found for Ask and MCP: which
// items answer, in what order, by which passages. The model is the stub
// provider; what it is asked and what it answers are set per test.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as ai from '../../../apps/server/ai/index.ts'
import type { Candidate } from '../../../apps/server/ai/rerank.ts'
import { rerank } from '../../../apps/server/find/rerank.ts'
import type { Hit, HitPassage } from '../../../apps/server/find/search.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

let llm = true
let answer: (cs: Candidate[]) => Promise<number[] | null>
let asked: { question: string; candidates: Candidate[] }[] = []

beforeEach(async () => {
  fresh()
  llm = true
  asked = []
  answer = async () => null
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          roleEnabled: role => role === 'llm' && llm,
          rerank: async (question, candidates) => {
            asked.push({ question, candidates })
            return answer(candidates)
          },
        }),
    },
  )
})

let next = 0
const passage = (text: string): HitPassage => ({
  id: ++next,
  kind: 'body',
  text,
  pos: next,
  at: null,
  page: null,
  foundId: null,
})
// An item saved under `title`, found with these passages, best first.
function hit(title: string, ...texts: string[]): Hit {
  const { id } = save({ title })
  return { itemId: id, how: 'words', score: 1, passages: texts.map(passage) }
}
const shape = (hits: Hit[]) => hits.map(h => [h.itemId, h.passages.map(p => p.text)])
// The number the model was shown a passage under.
const numberOf = (text: string) => asked[0].candidates.find(c => c.text === text)?.n

test("the model's order wins", async () => {
  const hits = [hit('Bread', 'Proof overnight.'), hit('Soup', 'Simmer.'), hit('Pasta', 'Brown the butter.')]
  answer = async () => [numberOf('Brown the butter.') ?? 0, numberOf('Proof overnight.') ?? 0]
  const out = await rerank(u, 'butter?', hits, 10)
  assert.deepEqual(shape(out), [
    [hits[2].itemId, ['Brown the butter.']],
    [hits[0].itemId, ['Proof overnight.']],
  ])
})

test('an item keeps only the passages the model chose', async () => {
  const hits = [hit('Pasta', 'Boil the water.', 'Brown the butter.')]
  answer = async () => [numberOf('Brown the butter.') ?? 0]
  assert.deepEqual(shape(await rerank(u, 'butter?', hits, 10)), [[hits[0].itemId, ['Brown the butter.']]])
})

test('items are cut at keep, in the order of their first chosen passage', async () => {
  const hits = [hit('A', 'a1', 'a2'), hit('B', 'b1'), hit('C', 'c1')]
  answer = async () => [numberOf('c1') ?? 0, numberOf('a2') ?? 0, numberOf('b1') ?? 0, numberOf('a1') ?? 0]
  assert.deepEqual(shape(await rerank(u, 'q', hits, 2)), [
    [hits[2].itemId, ['c1']],
    [hits[0].itemId, ['a2', 'a1']],
  ])
})

test('none means nothing was found', async () => {
  answer = async () => []
  assert.deepEqual(await rerank(u, 'q', [hit('Bread', 'Proof overnight.')], 10), [])
})

test("a failed call keeps search's order", async t => {
  const logged = t.mock.method(console, 'error', () => {})
  const hits = [hit('A', 'a'), hit('B', 'b'), hit('C', 'c')]
  for (const fails of [async () => null, async () => Promise.reject(new Error('timed out'))]) {
    logged.mock.resetCalls()
    answer = fails
    assert.deepEqual(await rerank(u, 'q', hits, 2), hits.slice(0, 2))
    const lines = logged.mock.calls.map(c => String(c.arguments[0]))
    assert.deepEqual(lines, ['[find] re-rank failed:'])
  }
})

test('with the language model off, nothing is asked', async () => {
  llm = false
  const hits = [hit('A', 'a'), hit('B', 'b')]
  assert.deepEqual(await rerank(u, 'q', hits, 1), hits.slice(0, 1))
  assert.equal(asked.length, 0)
})

// A caption said how spicy a kachori is 900 characters in: cut at 280, the save
// was let go of and Ask answered "I can't tell from your saves".
test('a detail deep in a caption is seen, but not by a small model on this machine', async t => {
  t.after(() => delete process.env.KOTHAI_AI_BASE_URL)
  const hits = [hit('Lucknow', `${'Four places to eat. '.repeat(45)}The kachori is fiery.`)]
  const seen = async (url: string) => {
    process.env.KOTHAI_AI_BASE_URL = url
    asked = []
    await rerank(u, 'how spicy is the kachori?', hits, 10)
    return asked[0].candidates[0].text
  }
  assert.match(await seen('https://api.anthropic.com/v1'), /fiery/)
  assert.equal((await seen('http://ollama:11434/v1')).length, 280)
})

test('nothing found asks nothing', async () => {
  assert.deepEqual(await rerank(u, 'q', [], 10), [])
  assert.equal(asked.length, 0)
})

test('at most two passages per item, each clipped, are shown', async () => {
  const long = 'x'.repeat(1400)
  await rerank(u, 'q', [hit('Pasta', long, 'second', 'third'), hit('Bread', 'Proof overnight.')], 10)
  assert.deepEqual(
    asked[0].candidates.map(c => [c.n, c.title, c.text]),
    [
      [1, 'Pasta', 'x'.repeat(1000)],
      [2, 'Pasta', 'second'],
      [3, 'Bread', 'Proof overnight.'],
    ],
  )
  assert.equal(asked[0].question, 'q')
})
