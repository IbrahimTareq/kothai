import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as ai from '../ai/index.ts'
import * as prompts from '../ai/prompts.ts'
import * as chats from '../core/db/chats.ts'
import { countItems } from '../core/db/items.ts'
import { ownerId } from '../core/db/open.ts'
import { searchAsk } from '../find/ask.ts'
import type { Found } from '../find/ask.ts'
import { toCard } from '../note-shape.ts'
import { json, readBody, saveImage } from '../lib/http.ts'
import { searchKey } from '../understand/embed-key.ts'

// readBody hands back `unknown`: the body is whatever the client posted and
// nothing has checked it. Narrowed at each use below rather than annotated.
//
// It guards the caught values too. `e.message` rather than the usual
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

const cards = (found: Found[]) => found.map(f => ({ ...toCard(f.item), score: f.score }))

// The question as a vector, to find by meaning. Null when there is nothing to
// compare it with, or no answer: the embedding model is often another service
// than the one that writes, and words alone still find most things.
async function meaningOf(userId: string, question: string): Promise<{ model: string; vector: number[] } | null> {
  const model = searchKey(userId)
  if (!model) return null
  try {
    // A question is embedded as a query, not as a document: see prompts.ts's
    // embedInput.
    return { model, vector: await ai.embedText(question, { mode: 'query' }) }
  } catch (e) {
    console.error('[ask] finding by words only:', isRecord(e) ? e.message : e)
    return null
  }
}

export async function handleAsk(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const u = ownerId()
  const body: unknown = await readBody(req)
  const fields: Record<string, unknown> = isRecord(body) ? body : {}
  const wantsStream = /text\/event-stream/.test(req.headers.accept || '')
  const question = (fields.question || '').toString().trim()
  const imageData = fields.image
  // A chat id is a uuid string (see chats.ts). Anything else matched no chat
  // before this narrowing either, and started a new one — which is what null
  // does, so the two agree.
  const asked = typeof fields.chatId === 'string' ? chats.get(u, fields.chatId) : null
  const chatId = asked ? asked.id : null
  if (!question && !imageData) return json(res, 400, { error: 'Ask a question.' })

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

  let out: ReturnType<typeof openStream> | null = null // set once the stream is open; until then errors are JSON

  // Persist the exchange so chats survive reloads and can be browsed/resumed.
  const record = async (answer: string, sources: Found[], image: string | null = null) => {
    if (ctl.signal.aborted) return out ? out.end() : undefined
    const chat = chats.appendExchange(
      u,
      chatId,
      { text: question, image },
      {
        text: answer,
        sources: sources.map(f => ({ ...f.item, score: f.score })),
      },
    )
    if (out) {
      out.send('done', { chatId: chat.id })
      out.end()
    } else json(res, 200, { answer, sources: cards(sources), chatId: chat.id })
  }

  // Once the stream is open a failure has to travel down it — the status line
  // has already gone out as 200.
  const fail = (code: number, payload: unknown) => {
    if (out) {
      out.send('error', payload)
      out.end()
    } else json(res, code, payload)
  }

  // Image attached to the question → answer about it directly with the vision model.
  if (imageData) {
    // String(), not a typeof guard: saveImage's regex .exec() coerces its
    // argument exactly this way, so this is the same read it always was.
    const img = await saveImage(String(imageData))
    if (!img) return json(res, 400, { error: 'Could not read the attached image.' })
    try {
      const answer = await ai.describeImage({
        absPath: img.absPath,
        prompt: question || 'What is in this image? Describe it in detail.',
      })
      return await record(answer, [], path.basename(img.absPath))
    } catch (e) {
      if (e instanceof ai.FeatureDisabledError) return fail(409, { error: e.message, code: e.code })
      return fail(500, { error: `Vision model error: ${isRecord(e) ? e.message : undefined}` })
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

    const sources = searchAsk(u, queryText, await meaningOf(u, queryText))
    // The cards can render while the prose is still arriving, so the sources
    // go out as soon as retrieval has them rather than with the answer.
    if (wantsStream) {
      out = openStream(res)
      out.send('sources', { sources: cards(sources) })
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
    await record(answer, sources)
  } catch (e) {
    if (e instanceof ai.FeatureDisabledError) return fail(409, { error: e.message, code: e.code })
    if (ctl.signal.aborted) return out ? out.end() : undefined
    if (out) return fail(500, { error: isRecord(e) ? e.message : undefined })
    throw e
  }
}
