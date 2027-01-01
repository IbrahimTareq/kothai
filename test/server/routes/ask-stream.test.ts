// The SSE contract for POST /api/v1/ask. The Ask view drives the whole thread off
// these frames, so their names, order and payload shapes are load-bearing: the
// sources arrive before any prose (the cards render while the answer is still
// being written), the deltas reconstruct the answer exactly, and `done` carries
// the chat id the client needs for follow-up questions.
import { test, mock, after, beforeEach } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import type { Plan } from '../../../apps/server/ai/plan.ts'
import type { AnswerStreamArgs } from '../../../apps/server/ai/providers/types.ts'
import { jsonBody, listenOnLoopback, record, records } from '../../helpers/http.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'
import { transcriptOf } from '@kothai/api/transcript'

// An attached picture is written to the uploads folder, fixed when config loads.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-ask-'))
mkdirSync(path.join(process.env.KOTHAI_DATA_DIR, 'uploads'))

const ANSWER = 'You saved a note about coffee [1].'
// The default streaming behaviour's chunks. Hoisted because String.match
// answers `string[] | null`, and a null degraded into an empty list would turn
// every "the answer arrives in more than one piece" assertion into a no-op.
const CHUNKS = ANSWER.match(/[\s\S]{1,6}/g)
assert.ok(CHUNKS)

// What the mocked provider does on the next call. Reassigned per test.
let answerBehaviour: (args: AnswerStreamArgs) => Promise<string>
// What the vision model does with a picture. Reset per test.
let describe: () => Promise<string>
// Which roles have an endpoint and a model. Reset to all-on per test.
let enabled: Record<string, boolean>
// What the model was given to answer from on the last call.
let context: AnswerStreamArgs['contextNotes']
// What the embedding model does with a question, and what it was asked.
let embed: () => Promise<number[]>
let embedded: unknown[][]
// What the re-rank was asked with. It keeps every candidate, in order, unless
// a test says otherwise.
let reranked: string[]
// What the model says a question wants, and what the re-rank keeps, by title.
let planned: Plan | null
let belongs: ((title: string) => boolean) | null
// What happens while it decides.
let judging: () => Promise<unknown>

mock.module('../../../apps/server/ai/index.ts', {
  namedExports: {
    FeatureDisabledError: class FeatureDisabledError extends Error {},
    statusSnapshot: () => ({
      roles: { llm: { state: 'ready' }, embed: { state: 'ready' }, vision: { state: 'ready' } },
    }),
    roleEnabled: (role: string) => enabled[role],
    embedText: (...args: unknown[]) => {
      embedded.push(args)
      return embed()
    },
    answer: async () => ANSWER,
    answerStream: (args: AnswerStreamArgs) => {
      context = args.contextNotes
      return answerBehaviour(args)
    },
    describeImage: () => describe(),
    plan: async () => planned,
    rerank: async (question: string, candidates: { n: number; title: string }[]) => {
      reranked.push(question)
      await judging()
      return candidates.filter(c => !belongs || belongs(c.title)).map(c => c.n)
    },
  },
})
// Imported at module scope, not inside before(): the mocks above are already
// installed by the time this line runs, and a module bound in a hook is
// `T | undefined` for the rest of the file.
const { handleAsk } = await import('../../../apps/server/routes/ask.ts')
const chats = await import('../../../apps/server/core/db/chats.ts')
const { passagesOf, saveVector, withoutVector } = await import('../../../apps/server/core/db/passages.ts')
const { queue } = await import('../../../apps/server/core/db/jobs.ts')
const { embedKey } = await import('../../../apps/server/understand/embed-key.ts')
const settings = await import('../../../apps/server/core/db/settings.ts')
const library = await import('../../helpers/library.ts')
const { patchItem, setContent } = await import('../../../apps/server/core/db/items.ts')
const { trashItem } = await import('../../../apps/server/core/db/trash.ts')
const { writeWords } = await import('../../../apps/server/understand/words.ts')
const { toChat } = await import('../../../apps/server/routes/wire.ts')
const put = library.save
// Gives each of an item's passages this vector, as the index job would, and the
// library a floor for the key, as find/floor.ts would once it was indexed.
function embedAs(id: string, vector: number[]) {
  const key = embedKey(library.u)
  assert.ok(key)
  for (const p of withoutVector(id, key)) saveVector(p, key, vector)
  settings.saveFloor(library.u, { floor: 0.44, key, items: 0 })
}

// The last request: when its handler was done, and when its client was gone.
let handled: Promise<unknown>
let hungUp: Promise<unknown>
const server = createServer((req, res) => {
  hungUp = once(res, 'close')
  handled = handleAsk({ userId: me(), accountId: me() }, req, res).catch(() => {
    if (!res.writableEnded) res.end()
  })
})
const base = `http://127.0.0.1:${await listenOnLoopback(server)}/api/v1/ask`
after(async () => {
  await new Promise<void>(r => {
    server.close(() => r())
  })
})

beforeEach(() => {
  library.fresh()
  put({ id: 'n1', title: 'A note', summary: 'About coffee.', url: 'https://x/1' })
  enabled = { llm: true, embed: true, vision: true }
  embed = async () => [0, 1]
  embedded = []
  reranked = []
  planned = null
  belongs = null
  judging = async () => {}
  describe = async () => 'an image'
  answerBehaviour = async ({ onToken }) => {
    for (const chunk of CHUNKS) onToken?.(chunk)
    return ANSWER
  }
})

const ids = (sources: unknown) => records(sources).map(s => s.id)

// Minimal SSE reader: returns the frames in arrival order.
async function askStream(body: Record<string, unknown>, init: RequestInit = {}) {
  const r = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    ...init,
  })
  const frames: { event: string; data: Record<string, unknown> }[] = []
  const text = await r.text()
  for (const frame of text.split('\n\n')) {
    const event = /^event: (.*)$/m.exec(frame)?.[1]
    const data = /^data: (.*)$/m.exec(frame)?.[1]
    if (event && data != null) frames.push({ event, data: record(JSON.parse(data)) })
  }
  return { res: r, frames }
}

test('streams sources, then deltas, then done', async () => {
  const { res, frames } = await askStream({ question: 'what about coffee?' })
  assert.equal(res.status, 200)
  const contentType = res.headers.get('content-type')
  assert.ok(typeof contentType === 'string')
  assert.match(contentType, /text\/event-stream/)
  assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform')

  assert.equal(frames[0].event, 'sources', 'sources must lead so the cards can render first')
  assert.deepEqual(ids(frames[0].data.sources), ['n1'])
  assert.equal(frames[frames.length - 1].event, 'done')

  const deltas = frames.filter(f => f.event === 'delta')
  assert.ok(deltas.length > 1, 'the answer must arrive in more than one piece')
  assert.equal(deltas.map(d => d.data.text).join(''), ANSWER, 'deltas must reconstruct the answer exactly')
})

test('with an llm endpoint and no embed model, ask answers from keyword retrieval rather than 503', async () => {
  enabled.embed = false
  const { res, frames } = await askStream({ question: 'what about coffee?' })
  assert.equal(res.status, 200)
  assert.deepEqual(ids(frames[0].data.sources), ['n1'])
  assert.equal(frames[frames.length - 1].event, 'done')
  assert.deepEqual(embedded, [])
})

test('a question is compared by meaning too, as a question and not as a document', async () => {
  embedAs(put({ id: 'dinner', title: 'Brown butter gnocchi', url: 'https://x/9' }).id, [1, 0])
  embed = async () => [0.9, 0.1]
  const { frames } = await askStream({ question: 'what should we eat' })
  assert.deepEqual(ids(frames[0].data.sources), ['dinner'], 'found without a word in common')
  assert.deepEqual(embedded, [['what should we eat', { mode: 'query' }]])
})

// The answer model and the embedding model are often two services.
test('with the embedding service down, or answering nonsense, words still answer', async t => {
  embedAs('n1', [1, 0])
  const logged = t.mock.method(console, 'error', () => {})
  for (const bad of [async () => Promise.reject(new Error('unreachable')), async () => [], async () => [1, 0, 0]]) {
    embed = bad
    const { frames } = await askStream({ question: 'what about coffee?' })
    assert.deepEqual(ids(frames[0].data.sources), ['n1'])
    assert.equal(frames[frames.length - 1].event, 'done')
  }
  assert.equal(logged.mock.callCount(), 1, 'and the failure is not kept quiet')
})

test('while the library is still being indexed for a new model, only words are used', async () => {
  embedAs('n1', [1, 0])
  embed = async () => [1, 0]
  queue(library.u, 'n1', 'index', { priority: 10, reason: 'reembed' })
  const { frames } = await askStream({ question: 'something to drink' })
  assert.deepEqual([frames[0].data.sources, embedded], [[], []])
})

test('done carries a chat id that the exchange was recorded under', async () => {
  const { frames } = await askStream({ question: 'what about coffee?' })
  const id = frames[frames.length - 1].data.chatId
  assert.ok(typeof id === 'string')
  const chat = chats.get(library.u, id)
  assert.ok(chat)
  assert.equal(chat.messages.length, 2)
  assert.equal(chat.messages[0].text, 'what about coffee?')
  assert.equal(chat.messages[1].text, ANSWER)
})

// A citation opens the passage it names (Tasks 10 and 11), so the cards carry
// the passages under the numbers the model was given them by.
test('answer sources carry the passages the model was shown, with the same numbers', async () => {
  put({
    id: 'n2',
    title: 'Another note',
    summary: 'More about coffee.',
    note: 'coffee with cardamom',
    url: 'https://x/5',
  })
  const { frames } = await askStream({ question: 'what about coffee?' })
  const shown = context.flatMap(note => note.passages.map(({ n, text }) => ({ n, text })))
  const sent = records(frames[0].data.sources).flatMap(s => records(s.passages).map(({ n, text }) => ({ n, text })))
  assert.ok(shown.length > 2, 'more than one passage, from more than one item')
  assert.deepEqual(sent, shown)
  assert.deepEqual(
    sent.map(p => p.n),
    sent.map((_, i) => i + 1),
  )
  for (const p of records(records(frames[0].data.sources)[0].passages))
    assert.deepEqual(Object.keys(p).sort(), ['at', 'foundId', 'id', 'kind', 'n', 'page', 'text'])
})

// The passage is what the answer was written from. Edited afterwards, the item
// would say something the answer never saw.
test('a chat keeps its sources’ passages after the item is edited', async () => {
  const { frames } = await askStream({ question: 'what about coffee?' })
  const sent = records(frames[0].data.sources)[0].passages
  assert.ok(records(sent).length, 'the answer was given a passage')
  const id = frames[frames.length - 1].data.chatId
  assert.ok(typeof id === 'string')
  patchItem(library.u, 'n1', { title: 'Tea now', summary: 'All about tea.' })
  const chat = chats.get(library.u, id)
  assert.ok(chat)
  assert.deepEqual(chat.messages[1].sources[0].passages, sent)
  const wire = toChat(chat).messages[1]
  assert.ok(wire.role === 'ai')
  assert.deepEqual(wire.sources[0].passages, sent)
})

test('a follow-up appends to the same chat rather than starting a new one', async () => {
  const first = await askStream({ question: 'what about coffee?' })
  const id = first.frames[first.frames.length - 1].data.chatId
  assert.ok(typeof id === 'string')
  const second = await askStream({ question: 'and tea?', chatId: id })
  assert.equal(second.frames[second.frames.length - 1].data.chatId, id)
  const chat = chats.get(library.u, id)
  assert.ok(chat)
  assert.equal(chat.messages.length, 4)
})

// Searched for with the turn before it, but with nothing by meaning only its
// own words have to be there: "and hotels?" needs hotels, not flights too.
test('a follow-up with no key finds by its own words', async () => {
  put({ id: 'hotels', title: 'Hotels in Lisbon', url: 'https://x/hotels' })
  const first = await askStream({ question: 'lisbon flights' })
  const chatId = first.frames[first.frames.length - 1].data.chatId
  const { frames } = await askStream({ question: 'and hotels?', chatId })
  assert.deepEqual(ids(frames[0].data.sources), ['hotels'])
})

// "and hotels?" alone names no trip: the re-rank would judge every candidate
// against a question with no subject, and keep none of the Lisbon ones.
test('a follow-up is re-ranked with the earlier turn', async () => {
  put({ id: 'hotels', title: 'Hotels in Lisbon', url: 'https://x/hotels' })
  const first = await askStream({ question: 'lisbon flights' })
  const chatId = first.frames[first.frames.length - 1].data.chatId
  await askStream({ question: 'and hotels?', chatId })
  assert.match(String(reranked.at(-1)), /lisbon flights/)
  assert.match(String(reranked.at(-1)), /and hotels\?/)
})

test('a second follow-up in a row still has the saves the chat is about', async () => {
  // "Which videos?" then "Send it again" name nothing: ten saves on one person
  // were answered from four about something else.
  library.fresh()
  put({ id: 'h1', title: 'Alex Hormozi on work', summary: 'Evenings count.', url: 'https://x/h1' })
  put({ id: 'v1', title: 'Send again: a drone clip', url: 'https://x/v1' })
  const ask = async (question: string, chatId?: string) =>
    (await askStream({ question, chatId })).frames.at(-1)?.data.chatId as string
  const chatId = await ask('Alex Hormozi content')
  await ask('Which ones?', chatId)
  await ask('Send it again', chatId)
  assert.ok(context.some(n => n.title === 'Alex Hormozi on work'))
  assert.match(String(reranked.at(-1)), /Alex Hormozi content/, 'and what they are judged by says so')
})

test('a save an earlier answer cited is not brought back from the trash', async () => {
  library.fresh()
  put({ id: 'h1', title: 'Alex Hormozi on work', summary: 'Evenings count.', url: 'https://x/h1' })
  put({ id: 'h2', title: 'Another thing', url: 'https://x/h2' })
  const first = await askStream({ question: 'Alex Hormozi content' })
  const chatId = first.frames.at(-1)?.data.chatId
  trashItem(library.u, 'h1')
  await askStream({ question: 'Send it again', chatId })
  assert.ok(!context.some(n => n.title === 'Alex Hormozi on work'))
})

// ---- saves shown as the answer ----------------------------------------------

const craft = () => {
  library.fresh()
  put({ id: 'c1', title: 'Cricut stickers', summary: 'Peel them.', url: 'https://x/c1' })
  put({ id: 'c2', title: 'Cricut bookmarks', summary: 'Magnets.', url: 'https://x/c2' })
  put({ id: 'c3', title: 'Cricut tips', summary: 'For beginners.', url: 'https://x/c3' })
}
// Picks saves by title, as the model does by the numbers it is shown, in pieces
// that cut the marker.
const shows = (titles: string[], search: string, line: string) => {
  answerBehaviour = async ({ contextNotes, onToken }) => {
    const n = titles.map(t => contextNotes.find(c => c.title === t)?.passages[0].n)
    const text = `SHOW: ${n.join(', ')}\nSEARCH: ${search}\n${line}`
    for (const piece of text.match(/[\s\S]{1,3}/g) ?? []) onToken?.(piece)
    return text
  }
}
const said = (frames: { event: string; data: Record<string, unknown> }[]) =>
  frames
    .filter(f => f.event === 'delta')
    .map(f => f.data.text)
    .join('')

test('asked to see saves, the answer is those saves in order, one line, and the search for the rest', async () => {
  craft()
  shows(['Cricut tips', 'Cricut stickers'], 'cricut', 'Two for a first machine [1].')
  const { frames } = await askStream({ question: 'show me cricut videos' })
  assert.equal(said(frames), 'Two for a first machine.', 'nobody reads the marker')
  const last = frames.filter(f => f.event === 'sources').at(-1)?.data
  assert.deepEqual(ids(last?.sources), ['c3', 'c1'])
  assert.deepEqual(last?.show, { all: { q: 'cricut', total: 3 } })

  // The chat opened again is the same answer.
  const chat = chats.get(library.u, String(frames.at(-1)?.data.chatId))
  assert.ok(chat)
  const kept = record(toChat(chat).messages[1])
  assert.deepEqual([kept.text, ids(kept.sources), kept.show], ['Two for a first machine.', ['c3', 'c1'], last?.show])
})

test('the rest is not offered when there is no more, or when the search does not find these', async () => {
  craft()
  const all = async (titles: string[], search: string) => {
    shows(titles, search, 'Here.')
    const { frames } = await askStream({ question: 'show me cricut videos' })
    return record(frames.filter(f => f.event === 'sources').at(-1)?.data.show).all
  }
  assert.equal(await all(['Cricut tips', 'Cricut stickers', 'Cricut bookmarks'], 'cricut'), null)
  assert.equal(await all(['Cricut tips'], 'knitting'), null)
})

test('a marker that names no save is dropped, and the words are the answer', async () => {
  craft()
  answerBehaviour = async ({ onToken }) => {
    onToken?.('SHOW: 99\nSEARCH: x\nNothing on that.')
    return 'SHOW: 99\nSEARCH: x\nNothing on that.'
  }
  const { frames } = await askStream({ question: 'show me cricut videos' })
  assert.equal(said(frames), 'Nothing on that.')
  assert.ok(frames.every(f => !f.data.show))
})

test('a follow-up to saves that were shown knows which they were', async () => {
  craft()
  shows(['Cricut tips', 'Cricut stickers'], 'cricut', 'Two for a first machine.')
  const first = await askStream({ question: 'show me cricut videos' })
  let told = ''
  answerBehaviour = async ({ history, onToken }) => {
    told = history?.at(-1)?.text ?? ''
    onToken?.(ANSWER)
    return ANSWER
  }
  await askStream({ question: 'more on the second one', chatId: first.frames.at(-1)?.data.chatId })
  assert.match(told, /1\. Cricut tips; 2\. Cricut stickers/)
  assert.ok(context.some(n => n.title === 'Cricut stickers'))
})

test('a newline in the answer cannot break the frame delimiter', async () => {
  const multiline = 'line one\n\nline two'
  answerBehaviour = async ({ onToken }) => {
    onToken?.(multiline)
    return multiline
  }
  const { frames } = await askStream({ question: 'q' })
  const deltas = frames.filter(f => f.event === 'delta')
  assert.equal(deltas.length, 1, 'a blank line inside the payload must not split it into two frames')
  assert.equal(deltas[0].data.text, multiline)
})

test('a provider failure mid-stream arrives as an error frame, not a dead connection', async () => {
  answerBehaviour = async ({ onToken }) => {
    onToken?.('partial')
    throw new Error('model exploded')
  }
  const { res, frames } = await askStream({ question: 'q' })
  assert.equal(res.status, 200, 'the status line is already sent — the failure has to travel down the stream')
  const err = frames.find(f => f.event === 'error')
  assert.ok(err, 'an error frame must be sent')
  assert.ok(typeof err.data.error === 'string')
  assert.match(err.data.error, /model exploded/)
  assert.equal(frames.filter(f => f.event === 'done').length, 0)
})

// A rejection is not necessarily an Error. The removed on-device provider
// rethrew the QVAC SDK's own rejection value unwrapped through ai/index.ts, so
// the caught value was whatever the SDK threw — and for `null`/`undefined` a bare `e.message`
// makes the catch block itself throw. That second failure lands after the 200
// SSE header is out, where the router's json(res, 500, …) can only produce
// ERR_HTTP_HEADERS_SENT: the client is left with a stream that just stops,
// carrying no error frame and no `done`, with nothing said about why.
test('a null rejection still reaches the client as an error frame', async () => {
  answerBehaviour = async ({ onToken }) => {
    onToken?.('partial')
    throw null
  }
  const { res, frames } = await askStream({ question: 'q' })
  assert.equal(res.status, 200)
  const err = frames.find(f => f.event === 'error')
  assert.ok(err, 'reading .message off the rejection must not become a second, unreportable failure')
  assert.equal(err.data.error, undefined, 'a null rejection has no message to report')
  assert.equal(frames.filter(f => f.event === 'done').length, 0)
})

// This asserts the mechanism, not just the outcome. An earlier version only
// checked that nothing was recorded, which stayed green while the disconnect
// listener was attached to the request stream — already closed by readBody, so
// it never fired and a stopped answer kept generating and saving itself.
test('a client hangup is observed by the provider as an abort', async () => {
  const gate = new AbortController()
  let sawAbort = false
  answerBehaviour = async ({ onToken, signal }) => {
    onToken?.('partial ')
    gate.abort()
    await new Promise<void>(r => {
      if (signal?.aborted) return r()
      signal?.addEventListener('abort', () => r(), { once: true })
      setTimeout(() => r(), 2000) // generous, so a real failure reads as "never fired"
    })
    sawAbort = Boolean(signal?.aborted)
    return 'partial '
  }
  await askStream({ question: 'q' }, { signal: gate.signal }).catch(() => {})
  await new Promise(r => setTimeout(r, 100))
  assert.equal(sawAbort, true, 'the signal handed to the provider must fire when the client goes away')
})

test('an aborted request records nothing — a stopped question is not a saved answer', async () => {
  const gate = new AbortController()
  answerBehaviour = async ({ onToken, signal }) => {
    onToken?.('partial ')
    gate.abort()
    await new Promise<void>(r => {
      if (signal?.aborted) return r()
      signal?.addEventListener('abort', () => r(), { once: true })
      setTimeout(() => r(), 2000)
    })
    return 'partial '
  }
  await askStream({ question: 'q' }, { signal: gate.signal }).catch(() => {})
  await new Promise(r => setTimeout(r, 100))
  assert.equal(chats.list(library.u).total, 0, 'no chat should have been written')
})

test('without the event-stream Accept header the response is still plain JSON', async () => {
  const r = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'what about coffee?' }),
  })
  const contentType = r.headers.get('content-type')
  assert.ok(typeof contentType === 'string')
  assert.match(contentType, /application\/json/)
  const d = await jsonBody(r)
  assert.equal(d.answer, ANSWER)
  assert.deepEqual(ids(d.sources), ['n1'])
  assert.ok(d.chatId)
})

test('the end of a long article, a person’s own note and the picture’s text are all found, and shown to the model', async () => {
  put({
    id: 'article',
    title: 'Long read',
    url: 'https://x/2',
    content: `${'Filler words here. '.repeat(400)}It ends in Ouagadougou.`,
  })
  put({ id: 'noted', title: 'A lamp', url: 'https://x/3', note: 'birthday present for mum' })
  put({ id: 'seen', title: 'A reel', url: 'https://x/4', imageText: 'a lighthouse at dusk' })
  // Nothing to find by meaning here, so every telling word has to be there
  // (find/search.ts): "birthday ideas" no longer finds the note.
  for (const [question, id] of [
    ['where does it end, Ouagadougou?', 'article'],
    ['a birthday present?', 'noted'],
    ['that lighthouse', 'seen'],
  ]) {
    const { frames } = await askStream({ question })
    assert.deepEqual(ids(frames[0].data.sources), [id], question)
  }
  assert.deepEqual(
    context[0].passages.map(({ kind, text }) => ({ kind, text })),
    [{ kind: 'image', text: 'a lighthouse at dusk' }],
  )
  await askStream({ question: 'a birthday present?' })
  assert.deepEqual(
    context[0].passages.map(({ kind, text }) => ({ kind, text })),
    [{ kind: 'note', text: 'birthday present for mum' }],
  )
  await askStream({ question: 'where does it end, Ouagadougou?' })
  assert.match(context[0].passages[0].text, /It ends in Ouagadougou\.$/)
})

test('a question about nothing that is saved reaches the model with no sources', async () => {
  const { frames } = await askStream({ question: 'what is the capital of Mongolia' })
  assert.deepEqual(frames[0].data.sources, [])
  assert.deepEqual(context, [])
})

test('an empty library answers without asking the model', async () => {
  library.fresh()
  answerBehaviour = async () => assert.fail('nothing to answer from')
  const r = await fetch(base, { method: 'POST', body: JSON.stringify({ question: 'anything?' }) })
  assert.match(String((await jsonBody(r)).answer), /haven't saved anything yet/)
})

const image = `data:image/png;base64,${Buffer.from('not really a picture').toString('base64')}`
const uploads = () => readdirSync(path.join(String(process.env.KOTHAI_DATA_DIR), 'uploads')).sort()

test('a question about an attached picture keeps the picture in the chat', async () => {
  const before = uploads().length
  const r = await fetch(base, { method: 'POST', body: JSON.stringify({ question: 'what is this?', image }) })
  const { chatId } = await jsonBody(r)
  assert.match(String(chats.get(library.u, String(chatId))?.messages[0].image?.name), /^[\w-]+\.png$/)
  assert.equal(uploads().length, before + 1)
})

// Neither question is in any chat, so nothing would ever have deleted its picture.
test('a picture question that fails, or is stopped, leaves no picture behind', async () => {
  const before = uploads()
  const ask = (signal?: AbortSignal) =>
    fetch(base, { method: 'POST', body: JSON.stringify({ question: 'what is this?', image }), signal })
  describe = async () => {
    throw new Error('the model is down')
  }
  assert.equal((await ask()).status, 500)
  await handled // the answer goes out before the picture is removed
  assert.deepEqual(uploads(), before)

  const gate = new AbortController()
  describe = async () => {
    assert.equal(uploads().length, before.length + 1, 'the model is given the picture')
    gate.abort()
    await hungUp
    return 'an image'
  }
  await assert.rejects(ask(gate.signal))
  await handled
  assert.deepEqual(uploads(), before)
})

// Sent with them, a find removed after the answer was back on the card each time
// it was opened from that answer: a card without any is asked for afresh.
test('sources leave out what the save names, live as in the chat kept of them', async () => {
  const { replaceFound } = await import('../../../apps/server/core/db/found.ts')
  replaceFound(library.u, 'n1', [
    { kind: 'place', name: 'Al Baik', city: null, details: {}, seenIn: 'caption', frameAt: null, frameFile: null },
  ])
  const { frames } = await askStream({ question: 'coffee?' })
  assert.equal('found' in records(frames[0].data.sources)[0], false)
})

// ---- a chat about one save ------------------------------------------------------

const HOSTED = 'https://api.openai.com/v1'
const LOCAL = 'http://ollama:11434/v1'
// Where the language model is decides how much of an item it is given.
const onModelAt = (t: TestContext, url: string) => {
  process.env.KOTHAI_AI_BASE_URL = url
  t.after(() => delete process.env.KOTHAI_AI_BASE_URL)
}
const minutes = (
  n: number,
  say = (i: number) => `Minute ${i} is about nothing much. ${'So it goes on. '.repeat(40)}`,
) => transcriptOf(Array.from({ length: n }, (_, i) => ({ at: i * 60, text: say(i) })))
const talk = (text: string, id = 'talk') => {
  put({ id, title: 'A talk', url: `https://x/${id}` })
  setContent(library.u, id, 'transcript', text)
  writeWords(library.u, id)
  return id
}
const given = () => context.flatMap(n => n.passages)

test('a question about one save is answered from it alone, and from all of it', async t => {
  onModelAt(t, HOSTED)
  const itemId = talk(minutes(60))
  put({ id: 'better', title: 'All about zebras', summary: 'zebra zebra zebra', url: 'https://x/z' })
  const { frames } = await askStream({ question: 'what does it say of zebras?', itemId })
  assert.deepEqual(ids(frames[0].data.sources), [itemId])
  const body = passagesOf(library.u, itemId).filter(p => p.kind === 'body')
  assert.deepEqual(
    given().map(p => [p.n, p.text]),
    body.map((p, i) => [i + 1, p.text]),
  )
  assert.deepEqual([reranked, embedded], [[], []], 'nothing was searched for')
})

test('what is sent and kept of it is only what a citation needs', async t => {
  onModelAt(t, HOSTED)
  const itemId = talk(minutes(60))
  answerBehaviour = async () => 'It says so [3], and again [7, 9].'
  const { frames } = await askStream({ question: 'what is it about?', itemId })
  const sent = records(records(frames[0].data.sources)[0].passages)
  assert.equal(sent.length, given().length, 'every number has its passage')
  assert.ok(JSON.stringify(sent).length < 40_000, 'without the whole hour a second time')
  // The start of its words is what finds a passage again (citedPassage).
  for (const [i, p] of sent.entries())
    assert.ok(given()[i].text.startsWith(String(p.text)) && String(p.text).length > 50)
  const chat = chats.get(library.u, String(frames.at(-1)?.data.chatId))
  assert.deepEqual(
    chat?.messages[1].sources[0].passages?.map(p => p.n),
    [3, 7, 9],
  )
})

for (const [why, url, long] of [
  ['a model on this machine', LOCAL, 60],
  ['a text too long to send whole', HOSTED, 400],
] as const)
  test(`with ${why}, the best of its passages are found and sent`, async t => {
    onModelAt(t, url)
    const itemId = talk(
      minutes(long, i => `Minute ${i}. ${i === 41 ? 'A zebra crossed the road.' : ''} ${'So it goes on. '.repeat(50)}`),
    )
    put({ id: 'better', title: 'All about zebras', summary: 'zebra zebra zebra', url: 'https://x/z' })
    enabled.embed = false
    const { frames } = await askStream({ question: 'where was the zebra?', itemId })
    assert.deepEqual(ids(frames[0].data.sources), [itemId])
    assert.ok(given().some(p => /zebra crossed/.test(p.text)))
    assert.ok(given().reduce((n, p) => n + p.text.length, 0) <= 12_000)
    assert.deepEqual(reranked, [])
  })

// Over the whole library, nothing close enough is an answer in itself. Of an item
// the person has open, it is not: they asked about this one.
test('inside one save, nothing need be close enough', async t => {
  onModelAt(t, LOCAL)
  const itemId = talk(minutes(60))
  embedAs(itemId, [1, 0])
  embed = async () => [0.1, 0.99]
  await askStream({ question: 'was it any good', itemId })
  assert.ok(given().length > 3, `${given().length} passages`)
  enabled.embed = false
  await askStream({ question: 'xylophone', itemId })
  assert.ok(given().length > 3, 'and with no key and no word in common, some of all of it')
})

test('a chat stays on the save it began on', async t => {
  onModelAt(t, HOSTED)
  const itemId = talk(minutes(3))
  const other = talk(minutes(3), 'other')
  const first = await askStream({ question: 'what is it about?', itemId })
  const chatId = first.frames.at(-1)?.data.chatId
  assert.equal(chats.get(library.u, String(chatId))?.item?.id, itemId)
  const { frames } = await askStream({ question: 'and then?', chatId })
  assert.deepEqual(ids(frames[0].data.sources), [itemId])
  const wrong = await askStream({ question: 'and here?', chatId, itemId: other })
  assert.equal(wrong.res.status, 400)
  const general = await askStream({ question: 'what about coffee?' })
  const no = await askStream({ question: 'and here?', chatId: general.frames.at(-1)?.data.chatId, itemId })
  assert.equal(no.res.status, 400, 'nor does one about everything become one about this')
})

test('a chat about a save now in the trash is not answered from the rest', async t => {
  onModelAt(t, HOSTED)
  const itemId = talk(minutes(3))
  talk(minutes(3), 'other')
  const { frames } = await askStream({ question: 'what is it about?', itemId })
  const chatId = frames.at(-1)?.data.chatId
  trashItem(library.u, itemId)
  const r = await fetch(base, { method: 'POST', body: JSON.stringify({ question: 'and then?', chatId }) })
  assert.deepEqual([r.status, (await jsonBody(r)).error], [404, 'The save this chat is about was deleted.'])
})

test('a save that is gone is a 404, and one with nothing to read is said to have none', async () => {
  const ask = async (itemId: string) => {
    const r = await fetch(base, { method: 'POST', body: JSON.stringify({ question: 'q', itemId }) })
    const { code, error } = await jsonBody(r)
    return [r.status, code, error]
  }
  assert.deepEqual((await ask('nope')).slice(0, 2), [404, 'not_found'])
  const itemId = talk(minutes(1))
  trashItem(library.u, itemId)
  assert.deepEqual((await ask(itemId)).slice(0, 2), [404, 'not_found'])
  assert.deepEqual(await ask('n1'), [409, 'no_text', 'This save has no text to ask about.'])
})

// ---- a goal, and saves filed as told ----------------------------------------

const spaces = await import('../../../apps/server/core/db/spaces.ts')
const { getItem, setTags } = await import('../../../apps/server/core/db/items.ts')
const { undoFiling } = await import('../../../apps/server/core/file-saves.ts')

const business = () => {
  library.fresh()
  put({ id: 'd1', title: 'Drone washing', summary: 'Cleaning a facade by drone.', url: 'https://x/d1' })
  put({ id: 'd2', title: 'More reviews', summary: 'Getting reviews for a local shop.', url: 'https://x/d2' })
  put({ id: 'd3', title: 'Banana bread', summary: 'Mash three.', url: 'https://x/d3' })
}
const group = (g: object) => ({ shown: false, only: [], about: 'x', searches: ['drone'], space: null, tags: [], ...g })
const last = (frames: { event: string; data: Record<string, unknown> }[]) =>
  record(frames.filter(f => f.event === 'sources').at(-1)?.data)
const filedAs = (frames: { event: string; data: Record<string, unknown> }[]) => record(record(last(frames).show).did)
const inSpace = (name: string) => spaces.all(library.u).find(s => s.name === name)?.itemIds

test('a goal is searched for in parts, so a save that never names it is found', async () => {
  business()
  planned = { want: 'gather', about: 'a drone washing business', searches: ['drone washing', 'reviews local'] }
  shows(['Drone washing', 'More reviews'], 'drone', 'The work, and getting customers.')
  const { frames } = await askStream({ question: 'what helps with a drone washing business?' })
  assert.deepEqual(ids(last(frames).sources), ['d1', 'd2'])
  assert.deepEqual(last(frames).show, { all: null }, 'no one search finds the rest of it')
})

test('told to put saves in a new space, it does, says so, and keeps it', async () => {
  business()
  planned = { want: 'file', groups: [group({ searches: ['drone', 'reviews'], space: 'Drone washing' })] }
  const { frames } = await askStream({ question: 'put my drone business saves in a space' })
  assert.equal(said(frames), 'Made the space **Drone washing** with 2 saves.')
  assert.deepEqual(inSpace('Drone washing')?.toSorted(), ['d1', 'd2'])
  assert.deepEqual(ids(last(frames).sources).toSorted(), ['d1', 'd2'])
  const chat = chats.get(library.u, String(frames.at(-1)?.data.chatId))
  assert.ok(chat)
  assert.deepEqual(record(toChat(chat).messages[1]).show, last(frames).show, 'and nothing only undoing needs')
})

test('a space of theirs is added to, whatever its case, and only what is not there', async () => {
  business()
  const { id } = spaces.create(library.u, { name: 'Side Work' })
  spaces.addItems(library.u, id, ['d1'])
  planned = { want: 'file', groups: [group({ searches: ['drone', 'reviews'], space: 'side work' })] }
  const { frames } = await askStream({ question: 'add my business saves to side work' })
  assert.equal(said(frames), 'Added to **Side Work**: 1 save.')
  assert.equal(spaces.all(library.u).length, 1)
})

test('one taken out of a space by hand is not put back by a search', async () => {
  business()
  const { id } = spaces.create(library.u, { name: 'Work' })
  spaces.removeItem(library.u, id, 'd1')
  planned = { want: 'file', groups: [group({ searches: ['drone', 'reviews'], space: 'Work' })] }
  await askStream({ question: 'add my business saves to work' })
  assert.deepEqual(inSpace('Work'), ['d2'])
})

test('"these" are the saves of the last answer, and only the ones named', async () => {
  business()
  shows(['More reviews', 'Drone washing'], 'x', 'Two.')
  const first = await askStream({ question: 'show me reviews or drone' })
  const chatId = first.frames.at(-1)?.data.chatId
  planned = { want: 'file', groups: [group({ shown: true, only: [2], searches: [], tags: ['Side Work'] })] }
  const { frames } = await askStream({ question: 'tag the second one side work', chatId })
  assert.equal(said(frames), 'Tagged 1 save **side-work**.')
  assert.deepEqual(getItem(library.u, 'd1')?.tags, ['side-work'])
  assert.deepEqual(getItem(library.u, 'd2')?.tags, [])
})

test('undoing takes back the space and the tags, and nothing else', async () => {
  business()
  setTags(library.u, 'd1', ['drones'], { edited: false })
  planned = { want: 'file', groups: [group({ space: 'Drones', tags: ['work', 'drones'] })] }
  const { frames } = await askStream({ question: 'space and tag my drone saves' })
  const { id } = filedAs(frames)
  assert.deepEqual(getItem(library.u, 'd1')?.tags, ['drones', 'work'])
  assert.equal(undoFiling(library.u, String(id), library.u), true)
  assert.deepEqual([getItem(library.u, 'd1')?.tags, getItem(library.u, 'd1')?.tagsEdited], [['drones'], false])
  assert.deepEqual(spaces.all(library.u), [])
  const chat = chats.get(library.u, String(frames.at(-1)?.data.chatId))
  assert.equal(chat?.messages[1].show?.did?.undone, true, 'the chat opened again says so')
  setTags(library.u, 'd1', ['work'], { edited: true })
  assert.equal(undoFiling(library.u, String(id), library.u), true)
  assert.deepEqual(getItem(library.u, 'd1')?.tags, ['work'], 'a second undo leaves what was done since')
  assert.equal(undoFiling(library.u, 'nope', library.u), false)
})

test('undoing leaves a new space they have since put something of their own in', async () => {
  business()
  planned = { want: 'file', groups: [group({ space: 'Drones' })] }
  const { frames } = await askStream({ question: 'put my drone saves in a space' })
  const did = filedAs(frames)
  spaces.addItems(library.u, String(records(did.spaces)[0].id), ['d3'])
  undoFiling(library.u, String(did.id), library.u)
  assert.deepEqual(inSpace('Drones'), ['d3'])
})

test('undoing puts one taken out by hand before back to taken out', async () => {
  business()
  shows(['Drone washing'], 'x', 'One.')
  const { id } = spaces.create(library.u, { name: 'Work' })
  spaces.removeItem(library.u, id, 'd1')
  const chatId = (await askStream({ question: 'show me drone' })).frames.at(-1)?.data.chatId
  planned = { want: 'file', groups: [group({ shown: true, searches: [], space: 'Work' })] }
  const { frames } = await askStream({ question: 'put it in work', chatId })
  assert.deepEqual(inSpace('Work'), ['d1'], 'told to by name, it goes in')
  undoFiling(library.u, String(filedAs(frames).id), library.u)
  assert.deepEqual(spaces.get(library.u, id)?.removedIds, ['d1'])
})

test('nothing that fits makes no space', async () => {
  business()
  belongs = () => false
  planned = { want: 'file', groups: [group({ space: 'Drones' })] }
  const { frames } = await askStream({ question: 'put my drone saves in a space' })
  assert.match(said(frames), /nothing was changed/)
  assert.deepEqual(spaces.all(library.u), [])
})

test('when the model cannot say which belong, nothing is filed on a guess', async () => {
  business()
  belongs = () => {
    throw new Error('down')
  }
  planned = { want: 'file', groups: [group({ space: 'Drones' })] }
  const { frames } = await askStream({ question: 'put my drone saves in a space' })
  assert.match(said(frames), /could not work out/)
  assert.deepEqual(spaces.all(library.u), [])
})

test('of two spaces asked for, one with nothing new is still spoken of', async () => {
  business()
  const { id } = spaces.create(library.u, { name: 'Reviews' })
  spaces.addItems(library.u, id, ['d2'])
  planned = {
    want: 'file',
    groups: [group({ space: 'Drones' }), group({ searches: ['reviews'], space: 'reviews' })],
  }
  const { frames } = await askStream({ question: 'sort drones and reviews into spaces' })
  assert.equal(said(frames), 'Made the space **Drones** with 1 save. Nothing new for **reviews**.')
})

test('a question stopped while its saves are looked for files nothing', async () => {
  business()
  const ctl = new AbortController()
  judging = async () => {
    ctl.abort()
    await hungUp
  }
  planned = { want: 'file', groups: [group({ space: 'Drones' })] }
  await assert.rejects(askStream({ question: 'put my drone saves in a space' }, { signal: ctl.signal }))
  await hungUp
  await handled
  assert.deepEqual(spaces.all(library.u), [])
})
