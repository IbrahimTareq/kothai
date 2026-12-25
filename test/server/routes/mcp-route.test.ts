// The connector over HTTP, as an assistant reaches it: JSON-RPC to POST /mcp
// with an mcp key. Words only here: no embedding model is set up, so
// queryMeaning answers null and search finds by words.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createKey } from '../../../apps/server/accounts/index.ts'
import { initProvider } from '../../../apps/server/ai/index.ts'
import type { Candidate } from '../../../apps/server/ai/rerank.ts'
import { addItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { passagesOf } from '../../../apps/server/core/db/passages.ts'
import { replaceFound } from '../../../apps/server/core/db/found.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { call } from '../../helpers/call.ts'
import { record } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

// Off unless a test turns it on; what it was asked, and what it answers.
let llm = false
let reranked: string[] = []
let answer: (candidates: Candidate[]) => number[] | null = () => null
await initProvider(
  {},
  {
    load: () =>
      provider({
        roleEnabled: role => role === 'llm' && llm,
        rerank: async (question, candidates) => {
          reranked.push(question)
          return answer(candidates)
        },
      }),
  },
)

let key = ''
beforeEach(() => {
  library.fresh()
  llm = false
  reranked = []
  key = createKey(library.u, 'Claude', 'mcp').token
})

// Streamable HTTP asks the client to accept both; the answer comes back as JSON.
const rpc = async (method: string, params: Record<string, unknown> = {}) => {
  const r = await call(
    'POST',
    '/mcp',
    { jsonrpc: '2.0', id: 1, method, params },
    { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream' },
  )
  assert.equal(r.status, 200, r.text)
  return record(r.body.result)
}
const tool = async (name: string, args: Record<string, unknown>) => {
  const result = await rpc('tools/call', { name, arguments: args })
  const [content] = result.content as { type: string; text: string }[]
  return { isError: result.isError === true, text: content.text }
}
type Result = { id: string; title: string; url: string; text: string }
const searched = async (args: Record<string, unknown>): Promise<Result[]> =>
  JSON.parse((await tool('search', args)).text).results

test('tools/list names search and fetch', async () => {
  const { tools } = await rpc('tools/list')
  assert.deepEqual((tools as { name: string }[]).map(t => t.name).sort(), ['fetch', 'search'])
})

test('search returns the item with a link that opens its best passage', async () => {
  const { id } = library.save({
    url: 'https://example.com/lisbon',
    title: 'Cheap flights to Lisbon',
    summary: 'Fares from Sydney.',
    note: 'go to Lisbon in spring',
    createdAt: '2026-03-04T10:00:00.000Z',
  })
  library.save({ title: 'Trains in Porto' })
  const [hit, ...rest] = await searched({ query: 'lisbon' })
  assert.equal(rest.length, 0)
  assert.equal(hit.id, id)
  assert.equal(hit.title, 'Cheap flights to Lisbon')
  const passage = Number(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/item/${id}\\?passage=(\\d+)$`).exec(hit.url)?.[1])
  assert.match(passagesOf(library.u, id).find(p => p.id === passage)?.text ?? '', /Lisbon/)
  assert.match(hit.text, /^Fares from Sydney\.$/m)
  assert.match(hit.text, /^their note: go to Lisbon in spring$/m)
  assert.match(hit.text, /^Original: https:\/\/example\.com\/lisbon$/m)
  assert.match(hit.text, /^Saved 2026-03-04$/m)
})

const PLACE = { kind: 'place', city: 'Shanghai', seenIn: 'caption', frameAt: null, frameFile: null } as const

test('search by kind place lists only found places, each said where it was seen', async () => {
  const { id } = library.save({ title: 'Shanghai trip' })
  replaceFound(library.u, id, [{ ...PLACE, name: 'Pushing Coffee', details: { what: 'café' } }])
  writeWords(library.u, id)
  library.save({ title: 'Coffee in Shanghai' })
  const [hit, ...rest] = await searched({ query: 'coffee', kind: 'place' })
  assert.equal(rest.length, 0)
  assert.equal(hit.id, id)
  assert.match(hit.text, /^caption: Place: Pushing Coffee — café, Shanghai$/m)
})

test('search by an item kind lists only items of that kind, and `since` only the newer', async () => {
  const video = library.save({ type: 'video', title: 'Lisbon by night', createdAt: '2026-05-01T00:00:00.000Z' })
  library.save({ title: 'Lisbon flights', createdAt: '2026-05-01T00:00:00.000Z' })
  const pdf = library.save({ type: 'pdf', title: 'Lisbon map', createdAt: '2025-01-01T00:00:00.000Z' })
  assert.deepEqual(
    (await searched({ query: 'lisbon', kind: 'video' })).map(r => r.id),
    [video.id],
  )
  assert.deepEqual(
    (await searched({ query: 'lisbon', kind: 'file' })).map(r => r.id),
    [pdf.id],
  )
  assert.equal((await searched({ query: 'lisbon', since: '2026-01-01' })).length, 2)
})

// A leaked key could otherwise send megabytes a call to the embedder and the re-rank.
test('a search query over 2000 characters is a tool error', async () => {
  assert.equal((await tool('search', { query: 'a'.repeat(2000) })).isError, false)
  assert.equal((await tool('search', { query: 'a'.repeat(2001) })).isError, true)
})

// Ask stops at ten; an assistant may ask for up to twenty.
test('search answers as many as `limit` asks, eight unless asked', async () => {
  for (let i = 0; i < 25; i++) library.save({ title: `Lisbon note ${i}` })
  assert.equal((await searched({ query: 'lisbon' })).length, 8)
  assert.equal((await searched({ query: 'lisbon', limit: 20 })).length, 20)
})

// More are searched than are kept, so that what the model moves up from below
// the limit can still be returned.
test('search results are re-ranked and cut to limit', async () => {
  for (let i = 0; i < 12; i++) library.save({ title: `Lisbon note ${i}` })
  llm = true
  answer = candidates => candidates.map(c => c.n).reverse()
  const all = await searched({ query: 'lisbon', limit: 20 })
  const cut = await searched({ query: 'lisbon', limit: 3 })
  assert.deepEqual(reranked, ['lisbon', 'lisbon'])
  assert.equal(all.length, 12)
  assert.deepEqual(
    cut.map(r => r.id),
    all.slice(0, 3).map(r => r.id),
  )
  llm = false
  const unranked = await searched({ query: 'lisbon', limit: 20 })
  assert.deepEqual(
    all.map(r => r.id),
    unranked.map(r => r.id).reverse(),
  )
})

test("search never returns another user's items", async () => {
  db().exec("INSERT INTO users (id, created_at) VALUES ('other', '9999')")
  const theirs = addItem('other', { type: 'link', url: 'https://example.com/theirs', title: 'Lisbon secrets' })
  writeWords('other', theirs.id)
  const mine = library.save({ title: 'Lisbon flights' })
  assert.deepEqual(
    (await searched({ query: 'lisbon' })).map(r => r.id),
    [mine.id],
  )
  assert.equal((await tool('fetch', { id: theirs.id })).isError, true)
})

test('fetch returns the full text clipped to 50,000 characters', async () => {
  const { id } = library.save({
    url: 'https://example.com/long',
    title: 'A long read',
    note: 'read on the train',
    siteText: 'a caption under the post',
    tags: ['travel'],
    content: `${'x'.repeat(50_000)}TAIL`,
  })
  const { isError, text } = await tool('fetch', { id })
  assert.equal(isError, false)
  const doc = JSON.parse(text)
  assert.equal(doc.id, id)
  assert.equal(doc.title, 'A long read')
  assert.match(doc.url, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/item/${id}$`))
  assert.match(doc.text, /read on the train/)
  assert.match(doc.text, /a caption under the post/)
  assert.ok(doc.text.includes('x'.repeat(50_000)))
  assert.ok(!doc.text.includes('xTAIL'))
  assert.match(doc.text, /^\(clipped at 50,000 characters\)$/m)
  assert.equal(doc.metadata.original, 'https://example.com/long')
  assert.deepEqual(doc.metadata.tags, ['travel'])
  assert.deepEqual(doc.metadata.found, [])
})

test('fetch lists the live finds with their details, and not a removed one', async () => {
  const { id } = library.save({ title: 'Shanghai trip' })
  const [, removed] = replaceFound(library.u, id, [
    { ...PLACE, name: 'Pushing Coffee', details: { what: 'café', area: "Jing'an" } },
    { ...PLACE, name: 'Seesaw Coffee', details: {} },
  ])
  db().prepare('UPDATE found SET removed_at = ? WHERE id = ?').run(new Date().toISOString(), removed.id)
  const doc = JSON.parse((await tool('fetch', { id })).text)
  assert.deepEqual(doc.metadata.found, [
    { kind: 'place', name: 'Pushing Coffee', city: 'Shanghai', details: { what: 'café', area: "Jing'an" } },
  ])
})

test('a text under 50,000 characters is not said to be clipped', async () => {
  const { id } = library.save({ url: 'https://example.com/short', content: 'A short read.' })
  assert.doesNotMatch((await tool('fetch', { id })).text, /clipped/)
})

test('an unknown id is a tool error, not a crash', async () => {
  const { isError, text } = await tool('fetch', { id: 'nobody' })
  assert.equal(isError, true)
  assert.match(text, /no item/i)
})
