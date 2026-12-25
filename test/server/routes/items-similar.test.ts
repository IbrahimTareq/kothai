// GET /items/similar: what a search found by meaning and not by its words,
// asked apart so the exact list never waits on an embedding call. Vectors have
// two numbers, at a chosen angle from the question's, as in find/search.test.ts.
import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as ai from '../../../apps/server/ai/index.ts'
import { saveVector, withoutVector } from '../../../apps/server/core/db/passages.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { embedKey } from '../../../apps/server/understand/embed-key.ts'
import { call } from '../../helpers/call.ts'
import { records } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import type { Saved } from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

let key = ''
let down = false
let asked: string[] = []
let reranked = 0
beforeEach(async () => {
  fresh()
  down = false
  asked = []
  reranked = 0
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          // The language model on too: the board must not use it even so.
          roleEnabled: role => role === 'embed' || role === 'llm',
          embedText: async text => {
            asked.push(text)
            if (down) throw new Error('the embedding service is down')
            return [1, 0]
          },
          rerank: async () => {
            reranked++
            return []
          },
        }),
    },
  )
  const embed = embedKey(u)
  assert.ok(embed)
  key = embed
  settings.saveFloor(u, { floor: 0.44, key, items: 0 })
})

function near(similarity: number, item: Saved) {
  const saved = save(item)
  for (const p of withoutVector(saved.id, key)) saveVector(p, key, [similarity, Math.sqrt(1 - similarity ** 2)])
  return saved
}
const similar = (qs: string) => call('GET', `/api/v1/items/similar?${qs}`)
const found = async (qs: string) => records((await similar(qs)).body.items).map(i => i.id)

test('similar returns meaning-only items, best first, not ones the words found', async () => {
  near(0.9, { id: 'worded', title: 'That pasta thing' })
  near(0.6, { id: 'close', title: 'Carbonara' })
  near(0.8, { id: 'closest', title: 'Cacio e pepe' })
  near(0.1, { id: 'far', title: 'Bicycle repair' })
  assert.deepEqual(await found('q=pasta'), ['closest', 'close'])
  const [first] = records((await similar('q=pasta')).body.items)
  assert.equal(first.title, 'Cacio e pepe', 'cards, not bare ids')
  assert.deepEqual(await found('q=pasta&exclude=closest'), ['close'], 'held for Undo')
})

test('it obeys type, source and space', async () => {
  near(0.9, { id: 'video', type: 'video', url: 'https://www.instagram.com/reel/a/' })
  near(0.8, { id: 'web', url: 'https://example.com/a' })
  near(0.7, { id: 'git', url: 'https://github.com/a/b' })
  const s = spaces.create(u, { name: 'S' })
  spaces.addItems(u, s.id, ['web', 'git'])
  assert.deepEqual(await found('q=pasta&type=video'), ['video'])
  assert.deepEqual(await found('q=pasta&source=github'), ['git'])
  assert.deepEqual(await found(`q=pasta&space=${s.id}`), ['web', 'git'])
  const gone = await similar('q=pasta&space=nope')
  assert.deepEqual([gone.status, gone.body.code], [404, 'not_found'])
})

// Filtered after the 24 were taken, a small space in a big library showed none.
test('the filters apply before the limit of 24', async () => {
  for (let i = 0; i < 25; i++) near(0.9, { id: `other${i}` })
  near(0.6, { id: 'mine', type: 'video' })
  assert.equal((await found('q=pasta')).length, 24)
  assert.deepEqual(await found('q=pasta&type=video'), ['mine'])
})

test('it is empty for an empty search and for a pasted link, and neither is embedded', async () => {
  near(0.9, { id: 'a' })
  for (const q of ['', '%20', encodeURIComponent('https://example.com/nothing-saved')])
    assert.deepEqual((await similar(`q=${q}`)).body, { items: [] }, q)
  assert.deepEqual(asked, [])
})

test('it is empty, not an error, when the provider fails', async () => {
  near(0.9, { id: 'a' })
  down = true
  const r = await similar('q=something+never+asked+before')
  assert.deepEqual([r.status, r.body, asked.length], [200, { items: [] }, 1])
})

test('/items/similar is not read as an item id', async () => {
  const r = await similar('q=anything')
  assert.deepEqual([r.status, r.body], [200, { items: [] }])
})

// Spec: re-ranking is "too slow for the board". Its answer would also empty a
// search the words had answered.
test('the board never calls the model', async () => {
  near(0.9, { id: 'worded', title: 'That pasta thing' })
  near(0.8, { id: 'closest', title: 'Cacio e pepe' })
  assert.deepEqual(
    records((await call('GET', '/api/v1/items?q=pasta')).body.items).map(i => i.id),
    ['worded'],
  )
  assert.deepEqual(await found('q=pasta'), ['closest'])
  assert.equal(reranked, 0)
})
