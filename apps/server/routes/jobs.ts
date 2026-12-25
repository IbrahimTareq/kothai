// The /api/v1/jobs routes: background work as a person sees it. What is left,
// what failed, reading what was saved before, the library-wide re-tag, and the
// scrolling client's priority hint.
import type { Jobs } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as ai from '../ai/index.ts'
import { prioritize, progress } from '../core/db/job-progress.ts'
import { retryFailed } from '../core/db/jobs.ts'
import { backlog, readBacklog, relabelAll } from '../understand/requests.ts'
import { json, readBodyAs } from '../lib/http.ts'

// How much background work is left and how much failed, and what a model has
// not read yet: `count` items, with what reading them is likely to take.
export function handleJobs(userId: string, res: ServerResponse): void {
  const u = userId
  const work = progress(u)
  // Nothing to offer with no model to read them.
  if (!ai.roleEnabled('vision') && !ai.roleEnabled('llm')) work.old = 0
  const body: Jobs = { ...backlog(u, work.old), ...work }
  json(res, 200, body)
}

// Both bulk-enrichment routes refuse the same way when there is no reachable
// provider, and the string is user-facing — two copies is two things to keep
// in step with each other and with the client that matches on the code.
const providerDown = (res: ServerResponse): void =>
  json(res, 503, {
    error: 'Inference endpoint is unavailable — check the connection and try again.',
    code: 'provider_unavailable',
  })

export function handleReadSaved(userId: string, res: ServerResponse, old = false) {
  if (!ai.available()) return providerDown(res)
  json(res, 200, { ok: true, ...readBacklog(userId, old) })
}

export function handleRetryFailed(userId: string, res: ServerResponse) {
  json(res, 200, { ok: true, retried: retryFailed(userId) })
}

// Re-tag everything: label the whole library again. Unlike the backlog above
// this deliberately re-does work that already succeeded. Hand-edited tags
// survive — see relabelAll.
export function handleRelabelAll(userId: string, res: ServerResponse) {
  if (!ai.available()) return providerDown(res)
  if (!ai.roleEnabled('llm')) {
    return json(res, 409, { error: 'Re-tagging needs the language model — enable it above.', code: 'llm_off' })
  }
  json(res, 200, { ok: true, queued: relabelAll(userId) })
}

// Viewport-priority hint from the scrolling client: the visible items whose
// page is still to be fetched go to the front of the line.
export async function handlePrioritize(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { ids } = await readBodyAs(req, bodies.prioritize)
  json(res, 200, { promoted: prioritize(userId, ids.slice(0, 200)) })
}
