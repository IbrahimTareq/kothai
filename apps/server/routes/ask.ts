import type { Answer, Item, SourcePassage } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as ai from '../ai/index.ts'
import * as prompts from '../ai/prompts.ts'
import * as chats from '../core/db/chats.ts'
import { countItems, getItem } from '../core/db/items.ts'
import { passagesOf } from '../core/db/passages.ts'
import type { Passage } from '../core/db/passages.ts'
import { removeUnused } from '../core/uploads.ts'
import { answerContext, itemContext } from '../find/ask.ts'
import type { Found } from '../find/ask.ts'
import { queryMeaning } from '../find/query.ts'
import { ASK_ITEMS, CANDIDATES, rerank } from '../find/rerank.ts'
import { search } from '../find/search.ts'
import type { Hit, HitPassage } from '../find/search.ts'
import { fail, json, readBodyAs, saveImage } from '../lib/http.ts'
import { toItem } from './wire.ts'

// For caught values. `e.message` rather than the usual
// `e instanceof Error ? e.message : e`: a QVAC rejection reached this file
// unwrapped (the removed on-device provider's describeImage and answerStream
// rethrew the SDK's own value), so what these messages have always printed is
// that property read, not a stringified throw. The guard only stops a null
// rejection from turning the read itself into a second failure — one thrown
// after the 200 SSE header is out, where the router's 500 cannot land.
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// Server-sent events, opened only once the request has cleared every gate —
// before that a plain JSON error is still the right answer, and the headers
// haven't been written yet.
function openStream(res: ServerResponse) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // tell a reverse proxy not to buffer the stream
  })
  return {
    // JSON.stringify escapes newlines, so a payload can never break the frame.
    send(event: string, data: unknown) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    end() {
      res.end()
    },
  }
}

// What an answer was given of each item, under the numbers it cites them by:
// what a citation opens, now and from the chat later.
const cited = (f: Found): SourcePassage[] =>
  f.passages.map(({ n, id, kind, text, at, page, foundId }) => ({ n, id, kind, text, at, page, foundId }))
// Without what each names (`found`), as in the chat kept of it: a find removed
// later came back each time the card was opened from this answer.
const cards = (found: Found[]): Item[] =>
  found.map(f => ({ ...toItem(f.item), found: undefined, score: f.score, passages: cited(f) }))

// The same for one save sent whole: an hour of speech is 200 passages, which would
// travel with every answer and be kept in the chat with each. A citation finds
// its passage by the start of its words (citedPassage).
const START = 160
const shortened = (found: Found[]): Found[] =>
  found.map(f => ({ ...f, passages: f.passages.map(p => ({ ...p, text: prompts.clip(p.text, START) })) }))
// The numbers an answer cites: [2], and [2, 3] as some models write it.
const citedNumbers = (answer: string): Set<number> =>
  new Set([...answer.matchAll(/\[([\d,;\s–-]+)\]/g)].flatMap(m => m[1].match(/\d+/g) ?? []).map(Number))
// And the chat keeps only those the answer cites.
function citedBy(answer: string, found: Found[]): Found[] {
  const numbers = citedNumbers(answer)
  return found.map(f => ({ ...f, passages: f.passages.filter(p => numbers.has(p.n)) }))
}

// What a follow-up can go back to: the saves the chat's answers cited, the last
// answer's first, with the passages it cited as they are now. Only candidates,
// after what the question itself found: the re-rank lets them go when it has
// moved on, and without one they are the first to be left out.
function earlier(userId: string, answers: { text: string; sources: chats.Source[] }[], found: Hit[]): Hit[] {
  const seen = new Set(found.map(h => h.itemId))
  const hits: Hit[] = []
  for (const { text, sources } of answers.toReversed()) {
    const numbers = citedNumbers(text)
    for (const { id: itemId, passages = [] } of sources) {
      const cited = passages.filter(p => numbers.has(p.n))
      if (!cited.length || seen.has(itemId) || !getItem(userId, itemId)) continue
      seen.add(itemId)
      // By their words: an id is given again once its passage is gone.
      const now = passagesOf(userId, itemId)
        .map((p, pos): HitPassage => ({ ...p, kind: p.kind as Passage['kind'], pos }))
        .filter(p => cited.some(c => p.text.startsWith(c.text)))
      if (now.length) hits.push({ itemId, how: 'words', score: 0, passages: now })
    }
  }
  return hits.slice(0, ASK_ITEMS)
}

export async function handleAsk(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const u = userId
  const fields = await readBodyAs(req, bodies.ask)
  const wantsStream = /text\/event-stream/.test(req.headers.accept || '')
  const question = (fields.question ?? '').trim()
  const imageData = fields.image
  // An id that names no chat starts a new one.
  const asked = fields.chatId ? chats.get(u, fields.chatId) : null
  const chatId = asked ? asked.id : null
  if (!question && !imageData) return fail(res, 400, 'invalid_input', 'Ask a question.')
  // A chat stays on the save it began on, or on everything.
  if (asked && fields.itemId && fields.itemId !== asked.itemId)
    return fail(res, 400, 'invalid_input', 'This chat is about something else.')
  // One in the trash is still what it is about: read as null, a follow-up was
  // answered from the whole library.
  const itemId = asked ? asked.itemId : fields.itemId
  const about = itemId ? getItem(u, itemId) : null
  if (itemId && !about)
    return fail(res, 404, 'not_found', asked ? 'The save this chat is about was deleted.' : 'item not found')
  if (about && !about.content?.text.trim()) return fail(res, 409, 'no_text', 'This save has no text to ask about.')

  // Feature gates: structured codes so the client can render a disabled state.
  if (imageData && !ai.roleEnabled('vision')) {
    return json(res, 409, {
      error: 'Image questions need the vision model — enable it in Settings.',
      code: 'vision_off',
    })
  }
  if (!imageData && !ai.roleEnabled('llm')) {
    return json(res, 409, { error: 'Ask needs the language model — enable it in Settings.', code: 'llm_off' })
  }

  // Stopping the answer stops the model: the client aborts its fetch, which
  // closes the request, which cancels the run. An abandoned exchange is
  // deliberately not recorded — a stopped question shouldn't reappear in the
  // history as though it had been answered.
  const ctl = new AbortController()
  // Listen on the RESPONSE, not the request. readBody() has already drained the
  // request stream by this point, and Node emits 'close' on an IncomingMessage
  // once the message is complete — so a listener attached here never fires, and
  // a stopped answer went on generating and recording itself. The response's
  // 'close' is the one that means "the client is gone"; writableEnded keeps a
  // normal finish from being read as a disconnect. req is kept as a belt-and-
  // braces second signal, harmless under the same guard.
  const onGone = () => {
    if (!res.writableEnded) ctl.abort()
  }
  res.on('close', onGone)
  req.on('close', onGone)

  // Set once the stream is open; until then errors are JSON. Cast, or the checker
  // holds it to null here for good: it is set inside `reply`.
  let out = null as ReturnType<typeof openStream> | null

  // Persist the exchange so chats survive reloads and can be browsed/resumed.
  const record = async (answer: string, sources: Found[], image: string | null = null) => {
    if (ctl.signal.aborted) return out ? out.end() : undefined
    const chat = chats.appendExchange(
      u,
      chatId,
      { text: question, image },
      {
        text: answer,
        sources: sources.map(f => ({ ...f.item, score: f.score, passages: cited(f) })),
      },
      about?.id,
    )
    if (out) {
      out.send('done', { chatId: chat.id })
      out.end()
    } else json(res, 200, { answer, sources: cards(sources), chatId: chat.id } satisfies Answer)
  }

  // Once the stream is open a failure has to travel down it — the status line
  // has already gone out as 200.
  const failed = (code: number, payload: unknown) => {
    if (out) {
      out.send('error', payload)
      out.end()
    } else json(res, code, payload)
  }

  // The answer written from what was found, as it is written, and kept.
  const reply = async (sources: Found[], history: ReturnType<typeof chats.recentMessages>) => {
    // The cards can render while the prose is still arriving, so the sources
    // go out as soon as retrieval has them rather than with the answer.
    if (wantsStream) {
      out = openStream(res)
      out.send('sources', { sources: cards(about ? shortened(sources) : sources) })
    }
    // `out` is a reassigned `let`, so a narrowing on it does not reach inside
    // the onToken closure; the alias is what makes it a plain non-null capture.
    const stream = out
    const answer = await ai.answerStream({
      question,
      contextNotes: sources.map(f => ({ ...f.item, passages: f.passages })),
      history,
      onToken: stream ? text => stream.send('delta', { text }) : undefined,
      signal: ctl.signal,
    })
    await record(answer, about ? citedBy(answer, sources) : sources)
  }

  // Image attached to the question → answer about it directly with the vision model.
  if (imageData) {
    const img = await saveImage(imageData)
    if (!img) return fail(res, 400, 'bad_image', 'Could not read the attached image.')
    try {
      const answer = await ai.describeImage({
        absPath: img,
        prompt: question || 'What is in this image? Describe it in detail.',
      })
      return await record(answer, [], path.basename(img))
    } catch (e) {
      if (e instanceof ai.FeatureDisabledError) return failed(409, { error: e.message, code: e.code })
      return failed(500, { error: `Vision model error: ${isRecord(e) ? e.message : undefined}`, code: 'model_failed' })
    } finally {
      // A question that failed or was stopped is in no chat, so nothing else would
      // ever delete its picture.
      await removeUnused([path.basename(img)])
    }
  }

  if (countItems(u) === 0) {
    return await record("You haven't saved anything yet. Paste a link, note, or image first!", [])
  }

  try {
    // The chat this question belongs to, so a follow-up ("what else did they
    // make?") can be both retrieved and answered in context. Read BEFORE the
    // exchange is recorded, so it holds the previous turns and not this one.
    const history = chats.recentMessages(u, chatId)
    // Retrieval gets the previous user turn prepended: a follow-up has no
    // subject in it, so on its own it finds nothing useful and retrieval would
    // answer a different question than the model is then asked.
    const queryText = prompts.retrievalQuery(question, history)

    if (about) return await reply(await itemContext(u, about, queryText, question), history)

    const meaning = await queryMeaning(u, queryText)
    // Thirty, not the ten kept: an answer the model moves up from rank 6-30 is
    // kept (find/rerank.ts). Search goes deeper for it, so this is also a
    // slightly different order when the re-rank falls back on search's.
    const found = search({ userId: u, text: queryText, question, use: 'ask', meaning, top: CANDIDATES })
    const answers = asked?.messages.slice(-history.length).filter(m => m.role === 'ai') ?? []
    const candidates = [...found, ...earlier(u, answers, found)]
    await reply(answerContext(u, await rerank(u, question, candidates, ASK_ITEMS, history)), history)
  } catch (e) {
    if (e instanceof ai.FeatureDisabledError) return failed(409, { error: e.message, code: e.code })
    if (ctl.signal.aborted) return out ? out.end() : undefined
    if (out) return failed(500, { error: isRecord(e) ? e.message : undefined, code: 'model_failed' })
    throw e
  }
}
