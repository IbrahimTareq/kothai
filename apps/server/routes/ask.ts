import type { Answer, Item, Shown, SourcePassage } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Who } from '../accounts/index.ts'
import * as ai from '../ai/index.ts'
import * as prompts from '../ai/prompts.ts'
import { FeatureDisabledError } from '../ai/roles.ts'
import * as chats from '../core/db/chats.ts'
import * as spaces from '../core/db/spaces.ts'
import { countItems, getItem } from '../core/db/items.ts'
import { passagesOf } from '../core/db/passages.ts'
import type { Passage } from '../core/db/passages.ts'
import { removeUnused } from '../core/uploads.ts'
import { answerContext, itemContext } from '../find/ask.ts'
import type { Found } from '../find/ask.ts'
import { queryMeaning } from '../find/query.ts'
import { gather } from '../find/gather.ts'
import { ASK_ITEMS, CANDIDATES, rerank } from '../find/rerank.ts'
import { search } from '../find/search.ts'
import type { Hit, HitPassage } from '../find/search.ts'
import { fail, json, readBodyAs, saveImage } from '../lib/http.ts'
import { carryOut } from './ask-file.ts'
import type { Carried } from './ask-file.ts'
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
function earlier(userId: string, answers: chats.ChatMessage[], found: Hit[]): Hit[] {
  const seen = new Set(found.map(h => h.itemId))
  const hits: Hit[] = []
  for (const { text, sources, show } of answers.toReversed()) {
    const numbers = citedNumbers(text)
    for (const { id: itemId, passages = [] } of sources) {
      const cited = show ? passages : passages.filter(p => numbers.has(p.n))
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

// An answer that shows saves instead of describing them, as answerSystemPrompt
// asks for it; one in words is null.
const SHOW = 'SHOW:'
function readShown(userId: string, answer: string, found: Found[], goal: boolean) {
  const m = /^\s*SHOW:([^\n]*)(?:\n+\s*SEARCH:([^\n]*))?(?:\n+([\s\S]*))?$/.exec(answer)
  if (!m) return null
  const text = (m[3] ?? '').replace(/\s*\[[\d,;\s–-]+\]/g, '').trim()
  const holding = (n: number) => found.find(f => f.passages.some(p => p.n === n))
  const picked = (m[1].match(/\d+/g) ?? []).flatMap(n => holding(Number(n)) ?? [])
  // One known by its title alone has no number to be picked by.
  const saves = picked.length ? [...new Set([...picked, ...found.filter(f => !f.passages.length)])] : []
  if (!saves.length) return { text: text || 'Nothing you saved fits that.', sources: found, show: undefined }
  // Every one was judged to help already (gather), and the model, picking again,
  // let half of them go. No search finds the rest: they share no word.
  if (goal) return { text, sources: [...new Set([...saves, ...found])], show: { all: null } satisfies Shown }
  // The words are the model's: offered only when they do find these, and more.
  const q = (m[2] ?? '').replace(/["“”.]/g, '').trim()
  const all = new Set(q ? search({ userId, text: q, use: 'board', meaning: null }).map(h => h.itemId) : [])
  const known = saves.filter(f => all.has(f.item.id)).length
  const more = all.size > saves.length && known * 2 >= saves.length
  return { text, sources: saves, show: { all: more ? { q, total: all.size } : null } satisfies Shown }
}

// Many saves for a goal, a little of each: at a passage's full length ten of them
// filled the room answerContext has.
const GOAL_ITEMS = 24
const GOAL_CHARS = 450
const brief = (hits: Hit[]): Hit[] =>
  hits
    .slice(0, GOAL_ITEMS)
    .map(h => ({ ...h, passages: h.passages.slice(0, 1).map(p => ({ ...p, text: prompts.clip(p.text, GOAL_CHARS) })) }))
// Between two that failed on a real library: "of real use" kept 11 saves for a
// drone washing business and none on getting customers; "could help with any
// part of it" kept 73, toddler shoes among them.
const HELPS =
  'Which of these would someone doing the following learn from or act on? Both what is about the work itself and advice that carries over to it as it stands, such as on getting customers, prices, sales or starting out, though it never mentions it. Not what is for another line of work, sells or shows off a product or service, or only shares a word with it. They are: '

// `userId`: the library asked about. `accountId`: who asked, whose chat it is.
export async function handleAsk(
  { userId: u, accountId }: Pick<Who, 'userId' | 'accountId'>,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const fields = await readBodyAs(req, bodies.ask)
  const wantsStream = /text\/event-stream/.test(req.headers.accept || '')
  const question = (fields.question ?? '').trim()
  const imageData = fields.image
  // An id that names no chat starts a new one.
  const asked = fields.chatId ? chats.get(accountId, fields.chatId) : null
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
  const record = async (answer: string, sources: Found[], image: string | null = null, show?: Carried['show']) => {
    if (ctl.signal.aborted) return out ? out.end() : undefined
    const chat = chats.appendExchange(
      accountId,
      chatId,
      { text: question, image },
      {
        text: answer,
        sources: sources.map(f => ({ ...f.item, score: f.score, passages: cited(f) })),
        show,
      },
      about?.id,
    )
    if (out) {
      out.send('done', { chatId: chat.id })
      out.end()
    } else
      json(res, 200, {
        answer,
        sources: cards(sources),
        show: chat.messages.at(-1)?.show ?? undefined,
        chatId: chat.id,
      } satisfies Answer)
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
  const reply = async (sources: Found[], history: ReturnType<typeof chats.recentMessages>, goal = false) => {
    // The cards can render while the prose is still arriving, so the sources
    // go out as soon as retrieval has them rather than with the answer.
    if (wantsStream) {
      out = openStream(res)
      out.send('sources', { sources: cards(about ? shortened(sources) : sources) })
    }
    // `out` is a reassigned `let`, so a narrowing on it does not reach inside
    // the onToken closure; the alias is what makes it a plain non-null capture.
    const stream = out
    let held = ''
    let inWords = !!about
    const answer = await ai.answerStream({
      question,
      contextNotes: sources.map(f => ({ ...f.item, passages: f.passages })),
      history,
      canShow: !about,
      onToken: stream
        ? text => {
            // Held back until it cannot be SHOW: nobody is to read the marker.
            if (!inWords) held += text
            if (!inWords && SHOW.startsWith(held.trimStart().slice(0, SHOW.length))) return
            stream.send('delta', { text: inWords ? text : held })
            inWords = true
          }
        : undefined,
      signal: ctl.signal,
    })
    const shown = about ? null : readShown(u, answer, sources, goal)
    if (shown) {
      if (shown.show) stream?.send('sources', { sources: cards(shown.sources), show: shown.show })
      if (shown.text) stream?.send('delta', { text: shown.text })
      return await record(shown.text, shown.sources, null, shown.show)
    }
    if (!inWords && held) stream?.send('delta', { text: held })
    await record(answer, about ? citedBy(answer, sources) : sources)
  }

  // Saves filed as they were told to be, said and kept at once: nothing is
  // waited for between the two, so what was done is always there to be undone.
  const filed = async ({ text, sources, show }: Carried) => {
    if (wantsStream && !ctl.signal.aborted) {
      out = openStream(res)
      const { items: _, ...shown } = show ?? { all: null }
      out.send('sources', { sources: cards(sources), show: show && shown })
      out.send('delta', { text })
    }
    await record(text, sources, null, show)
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
      if (e instanceof FeatureDisabledError) return failed(409, { error: e.message, code: e.code })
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
    const history = chats.recentMessages(accountId, chatId)
    // Retrieval gets the previous user turn prepended: a follow-up has no
    // subject in it, so on its own it finds nothing useful and retrieval would
    // answer a different question than the model is then asked.
    const queryText = prompts.retrievalQuery(question, history)

    if (about) return await reply(await itemContext(u, about, queryText, question), history)

    // What is wanted, asked while the search for an answer goes on: nearly every
    // question wants one, and would otherwise wait for this first.
    const wanted = ai
      .plan(
        question,
        history,
        spaces.all(u).map(s => s.name),
      )
      .catch(e => {
        console.error('[ask] no plan, so an answer:', e instanceof Error ? e.message : e)
        return null
      })
    const meaning = await queryMeaning(u, queryText)
    // Thirty, not the ten kept: an answer the model moves up from rank 6-30 is
    // kept (find/rerank.ts). Search goes deeper for it, so this is also a
    // slightly different order when the re-rank falls back on search's.
    const found = search({ userId: u, text: queryText, question, use: 'ask', meaning, top: CANDIDATES })
    const answers = asked?.messages.slice(-history.length).filter(m => m.role === 'ai') ?? []
    const candidates = [...found, ...earlier(u, answers, found)]
    const [plan, best] = await Promise.all([wanted, rerank(u, question, candidates, ASK_ITEMS, history)])
    if (plan?.want === 'file') {
      const last = asked?.messages.findLast(m => m.role === 'ai')
      return await filed(await carryOut(u, plan.groups, last, () => ctl.signal.aborted))
    }
    const goal = plan?.want === 'gather' ? await gather(u, HELPS + plan.about, plan.searches) : null
    // Nothing of use is what search found for the question itself, to say so from.
    if (goal?.hits.length) return await reply(answerContext(u, brief(goal.hits)), history, true)
    await reply(answerContext(u, best), history)
  } catch (e) {
    if (e instanceof FeatureDisabledError) return failed(409, { error: e.message, code: e.code })
    if (ctl.signal.aborted) return out ? out.end() : undefined
    if (out) return failed(500, { error: isRecord(e) ? e.message : undefined, code: 'model_failed' })
    throw e
  }
}
