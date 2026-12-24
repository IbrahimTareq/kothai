// Tests for chats.recentMessages — the tail of a conversation that Ask feeds
// to the answer prompt and to the retrieval query.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'
import * as chats from '../../../../apps/server/core/db/chats.ts'
import { addItem, deleteItem, getItem } from '../../../../apps/server/core/db/items.ts'
import { setThumb } from '../../../../apps/server/core/db/files.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

const source = () => ({ ...addItem(u, { type: 'link', url: 'https://x/1', title: 'A' }), score: 0.5 })

function seed(turns: [string, string][]) {
  let id: string | null = null
  for (const [q, a] of turns) {
    const chat: chats.Chat = chats.appendExchange(u, id, { text: q }, { text: a, sources: [source()] })
    id = chat.id
  }
  // Every caller seeds at least one turn and then uses the id as a string. A
  // null here means the fixture was called with no turns, which is a bug in
  // the test rather than a case worth branching on at each call site.
  assert.ok(id)
  return id
}

// Same reasoning for get(), which answers `Chat | null`: every id below came
// out of seed() moments earlier.
function chatOf(id: string) {
  const chat = chats.get(u, id)
  assert.ok(chat, `no chat found for ${id}`)
  return chat
}

test('returns the last N exchanges in order, oldest first', async () => {
  const id = seed([
    ['q1', 'a1'],
    ['q2', 'a2'],
    ['q3', 'a3'],
    ['q4', 'a4'],
  ])
  const out = chats.recentMessages(u, id, 2)
  assert.deepEqual(out, [
    { role: 'user', text: 'q3' },
    { role: 'ai', text: 'a3' },
    { role: 'user', text: 'q4' },
    { role: 'ai', text: 'a4' },
  ])
})

test('drops the cited-sources snapshot each AI message carries', async () => {
  const id = seed([['q1', 'a1']])
  // Replaying an older turn's sources would put stale, unranked evidence
  // beside the notes this turn actually retrieved.
  assert.ok(chats.recentMessages(u, id).every(m => !('sources' in m)))
})

test('a new chat and an unknown id both yield an empty history, never a throw', async () => {
  assert.deepEqual(chats.recentMessages(u, null), [])
  assert.deepEqual(chats.recentMessages(u, undefined), [])
  assert.deepEqual(chats.recentMessages(u, 'no-such-chat'), [])
})

test('a chat shorter than the window returns everything it has', async () => {
  const id = seed([['only q', 'only a']])
  assert.equal(chats.recentMessages(u, id, 3).length, 2)
})

// ---- rename --------------------------------------------------------------
// The title is otherwise derived from the first question, which is a poor
// label for a thread that wandered.

test('rename replaces the derived title and bumps updatedAt', async () => {
  const id = seed([['what did I save about coffee?', 'a1']])
  const before = chatOf(id).updatedAt
  await new Promise(r => setTimeout(r, 2))
  const out = chats.rename(u, id, '  Coffee gear  ')
  assert.ok(out)
  assert.equal(out.title, 'Coffee gear', 'the title is trimmed')
  assert.equal(chatOf(id).title, 'Coffee gear')
  assert.ok(chatOf(id).updatedAt >= before)
})

test('rename refuses an empty or whitespace-only title', async () => {
  const id = seed([['q1', 'a1']])
  assert.equal(chats.rename(u, id, '   '), null)
  assert.equal(chats.rename(u, id, ''), null)
  assert.equal(chatOf(id).title, 'q1', 'the original title survives a rejected rename')
})

// The list and the bar over a chat both showed "…and tell me what is mis".
test('a long first question is cut at a word, and marked as cut', () => {
  const words = 'Plan me a slow week in Andalusia from what I have saved, and tell me what is missing.'
  const { title } = chatOf(seed([[words, 'a1']]))
  assert.equal(title, 'Plan me a slow week in Andalusia from what I have saved, and tell me what is…')
  assert.equal(chatOf(seed([['x'.repeat(200), 'a1']])).title.length, 80, 'one unbroken word still fits')
  assert.equal(chatOf(seed([['x'.repeat(80), 'a1']])).title, 'x'.repeat(80), 'one that fits is left alone')
})

test('rename caps the title at the same length as a derived one', async () => {
  const id = seed([['q1', 'a1']])
  const out = chats.rename(u, id, 'x'.repeat(200))
  assert.ok(out)
  assert.equal(out.title.length, 80)
})

test('renaming an unknown chat is a no-op, not a throw', async () => {
  assert.equal(chats.rename(u, 'no-such-id', 'Anything'), null)
})

// ---- paged list ----------------------------------------------------------
// The Ask page renders one screenful and walks the rest with "Load more", so
// list() has to page without ever repeating or dropping a chat.

test('list pages newest-first and reports the full total', async () => {
  for (const q of ['q1', 'q2', 'q3', 'q4', 'q5']) seed([[q, 'a']])
  const first = chats.list(u, { limit: 2 })
  assert.equal(first.total, 5, 'total counts every chat, not just the page')
  assert.deepEqual(
    first.chats.map(c => c.title),
    ['q5', 'q4'],
  )
  const second = chats.list(u, { before: first.next, limit: 2 })
  assert.deepEqual(
    second.chats.map(c => c.title),
    ['q3', 'q2'],
  )
})

test('walking every page reproduces the whole list exactly once', async () => {
  for (const q of ['q1', 'q2', 'q3', 'q4', 'q5']) seed([[q, 'a']])
  const seen = []
  let before: number | null = null
  do {
    const page: ReturnType<typeof chats.list> = chats.list(u, { before, limit: 2 })
    seen.push(...page.chats.map(c => c.id))
    before = page.next
  } while (before !== null)
  assert.equal(seen.length, 5)
  assert.equal(new Set(seen).size, 5, 'no chat appears on two pages')
})

test('an omitted limit returns everything, for callers that are not paging', async () => {
  for (const q of ['q1', 'q2', 'q3']) seed([[q, 'a']])
  assert.equal(chats.list(u).chats.length, 3)
})

test('a question moves its chat to the front, and so does a rename', () => {
  const a = seed([['a', '1']])
  const b = seed([['b', '1']])
  const order = () => chats.list(u).chats.map(c => c.id)
  assert.deepEqual(order(), [b, a])
  chats.appendExchange(u, a, { text: 'more' }, { text: '2' })
  assert.deepEqual(order(), [a, b])
  chats.rename(u, b, 'B')
  assert.deepEqual(order(), [b, a])
  assert.equal(chats.list(u).chats.find(c => c.id === a)?.questions, 2)
})

test('an answer keeps its sources as they were, after the item has gone', () => {
  const item = addItem(u, { type: 'link', url: 'https://x/1', title: 'Before', tags: ['t'] })
  setThumb(u, item.id, { name: 'meta-a.jpg', ratio: 1.5 })
  const card = getItem(u, item.id)
  assert.ok(card)
  const chat = chats.appendExchange(
    u,
    null,
    { text: 'q', image: 'asked.png' },
    { text: 'a', sources: [{ ...card, score: 0.5 }] },
  )
  const read = () => chats.get(u, chat.id)?.messages
  assert.equal(read()?.[0].image?.name, 'asked.png')
  assert.deepEqual(read()?.[1].sources[0].thumb?.name, 'meta-a.jpg')
  deleteItem(u, item.id)
  const [kept] = read()?.[1].sources ?? []
  assert.deepEqual([kept.title, kept.tags, kept.score, kept.thumb], ['Before', ['t'], 0.5, null])
  assert.ok(!('content' in kept), 'the whole article is not copied into the chat')
})

test('removing a chat takes its messages and files with it', () => {
  const chat = chats.appendExchange(u, null, { text: 'q', image: 'asked.png' }, { text: 'a' })
  assert.deepEqual(chats.remove(u, chat.id), ['asked.png'])
  assert.equal(chats.remove(u, chat.id), null)
  for (const t of ['chats', 'chat_messages', 'files'])
    assert.equal(db().prepare(`SELECT count(*) AS n FROM ${t}`).get()?.n, 0, t)
})

test('another user sees and changes nothing', () => {
  const id = seed([['q', 'a']])
  assert.equal(chats.get('other', id), null)
  assert.deepEqual(chats.recentMessages('other', id), [])
  assert.equal(chats.rename('other', id, 'x'), null)
  assert.equal(chats.remove('other', id), null)
  assert.deepEqual(chats.all('other'), [])
  assert.equal(chats.list('other').total, 0)
})
