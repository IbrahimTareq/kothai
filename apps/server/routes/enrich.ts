// The /api/enrich/* routes: background work as a person sees it. What is left,
// what failed, reading what was saved before, the library-wide re-tag, and the
// scrolling client's priority hint.
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as ai from '../ai/index.ts'
import { prioritize, progress } from '../core/db/job-progress.ts'
import { retryFailed } from '../core/db/jobs.ts'
import { ownerId } from '../core/db/open.ts'
import { backlog, readBacklog, relabelAll } from '../understand/requests.ts'
import { json, readBody } from '../lib/http.ts'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// How much background work is left and how much failed, and what a model has
// not read yet: `count` items, with what reading them is likely to take.
export function handleBacklog(res: ServerResponse): void {
  const u = ownerId()
  json(res, 200, { ...backlog(u), ...progress(u) })
}

// Both bulk-enrichment routes refuse the same way when there is no reachable
// provider, and the string is user-facing — two copies is two things to keep
// in step with each other and with the client that matches on the code.
const providerDown = (res: ServerResponse): void =>
  json(res, 503, {
    error: 'Inference endpoint is unavailable — check the connection and try again.',
    code: 'provider_unavailable',
  })

export function handleEnrichBacklog(res: ServerResponse) {
  if (!ai.available()) return providerDown(res)
  json(res, 200, { ok: true, ...readBacklog(ownerId()) })
}

export function handleRetryFailed(res: ServerResponse) {
  json(res, 200, { ok: true, retried: retryFailed(ownerId()) })
}

// Re-tag everything: label the whole library again. Unlike the backlog above
// this deliberately re-does work that already succeeded. Hand-edited tags
// survive — see relabelAll.
export function handleRetagAll(res: ServerResponse) {
  if (!ai.available()) return providerDown(res)
  if (!ai.roleEnabled('llm')) {
    return json(res, 409, { error: 'Re-tagging needs the language model — enable it above.', code: 'llm_off' })
  }
  json(res, 200, { ok: true, queued: relabelAll(ownerId()) })
}

// Viewport-priority hint from the scrolling client: the visible items whose
// page is still to be fetched go to the front of the line.
export async function handlePrioritize(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req)
  const fields = isRecord(body) ? body : {}
  const ids: string[] = Array.isArray(fields.ids) ? fields.ids.filter(x => typeof x === 'string').slice(0, 200) : []
  json(res, 200, { promoted: prioritize(ownerId(), ids) })
}
