import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import http from 'node:http'
import { BadBody, fail, json, serveStatic } from './lib/http.ts'
import { PASSWORD } from './config.ts'
import { authGate } from './routes/auth.ts'
import {
  handleDeleteItem,
  handleItem,
  handleItems,
  handleItemSlides,
  handleRelabelItem,
  handleSaveItem,
  handleUpdateItem,
} from './routes/items.ts'
import { handleChanges } from './routes/changes.ts'
import { handleFile } from './routes/files.ts'
import { handleImport } from './routes/import.ts'
import { handleDuplicates } from './routes/duplicates.ts'
import { handleUsage } from './routes/usage.ts'
import { handleExport } from './routes/export.ts'
import { handleBackup, handleRestore } from './routes/backup.ts'
import { handleListBackups, handleSetBackups, handleDownloadBackup } from './routes/backups.ts'
import { handleWipe } from './routes/wipe.ts'
import { handleAsk } from './routes/ask.ts'
import { withTrigger } from './ai/usage.ts'
import { handleGetCaptureToken, handleCreateCaptureToken, handleClearCaptureToken } from './routes/capture-token.ts'
import { handleChats, handleChat, handleRenameChat, handleDeleteChat } from './routes/chats.ts'
import {
  handleAddToSpace,
  handleCreateSpace,
  handleDeleteSpace,
  handleRemoveFromSpace,
  handleSpaces,
  handleUpdateSpace,
} from './routes/spaces.ts'
import { handleInfo, handleStatus } from './routes/status.ts'
import {
  handleGetSettings,
  handleSaveSettings,
  handleSetup,
  handleSaveEndpoint,
  handleClearEndpoint,
} from './routes/settings.ts'
import { handleJobs, handlePrioritize, handleReadSaved, handleRelabelAll, handleRetryFailed } from './routes/jobs.ts'
import { match } from './routes/match.ts'
import type { Route } from './routes/match.ts'
import { handleSetupTest } from './routes/ai-test.ts'
import { handleGetTelegram, handleSaveTelegram, handleClearTelegram } from './routes/telegram.ts'

// Every route but the two that answer before the password gate (below).
export const routes: Route[] = [
  ['GET', '/api/v1/items', c => handleItems(c.res, c.url)],
  ['POST', '/api/v1/items', c => handleSaveItem(c.req, c.res)],
  ['GET', '/api/v1/items/duplicates', c => handleDuplicates(c.res)],
  ['GET', '/api/v1/items/:id', c => handleItem(c.res, c.params.id)],
  ['PATCH', '/api/v1/items/:id', c => handleUpdateItem(c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/items/:id', c => handleDeleteItem(c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/relabel', c => handleRelabelItem(c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/slides', c => handleItemSlides(c.res, c.params.id)],
  ['GET', '/api/v1/files/:id', c => handleFile(c.req, c.res, c.params.id)],
  ['GET', '/api/v1/changes', c => handleChanges(c.res, c.url)],

  ['GET', '/api/v1/spaces', c => handleSpaces(c.res)],
  ['POST', '/api/v1/spaces', c => handleCreateSpace(c.req, c.res)],
  ['PATCH', '/api/v1/spaces/:id', c => handleUpdateSpace(c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/spaces/:id', c => handleDeleteSpace(c.res, c.params.id)],
  ['PUT', '/api/v1/spaces/:id/items/:itemId', c => handleAddToSpace(c.res, c.params.id, c.params.itemId)],
  ['DELETE', '/api/v1/spaces/:id/items/:itemId', c => handleRemoveFromSpace(c.res, c.params.id, c.params.itemId)],

  // Labelled for the Settings usage panel (ai/usage.ts). Background work
  // carries its own label, on its job.
  ['POST', '/api/v1/ask', c => withTrigger('ask', () => handleAsk(c.req, c.res))],
  ['GET', '/api/v1/chats', c => handleChats(c.res, c.url.searchParams)],
  ['GET', '/api/v1/chats/:id', c => handleChat(c.res, c.params.id)],
  ['PATCH', '/api/v1/chats/:id', c => handleRenameChat(c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/chats/:id', c => handleDeleteChat(c.res, c.params.id)],

  ['GET', '/api/v1/status', c => handleStatus(c.res)],
  ['GET', '/api/v1/settings', c => handleGetSettings(c.res)],
  ['PATCH', '/api/v1/settings', c => handleSaveSettings(c.req, c.res)],
  ['PUT', '/api/v1/settings/ai', c => handleSaveEndpoint(c.req, c.res)],
  ['DELETE', '/api/v1/settings/ai', c => handleClearEndpoint(c.req, c.res)],
  ['POST', '/api/v1/settings/ai/test', c => handleSetupTest(c.req, c.res)],
  ['GET', '/api/v1/settings/telegram', c => handleGetTelegram(c.res)],
  ['PUT', '/api/v1/settings/telegram', c => handleSaveTelegram(c.req, c.res)],
  ['DELETE', '/api/v1/settings/telegram', c => handleClearTelegram(c.res)],
  ['POST', '/api/v1/setup', c => handleSetup(c.req, c.res)],
  ['GET', '/api/v1/capture-token', c => handleGetCaptureToken(c.res)],
  ['POST', '/api/v1/capture-token', c => handleCreateCaptureToken(c.res)],
  ['DELETE', '/api/v1/capture-token', c => handleClearCaptureToken(c.res)],
  ['GET', '/api/v1/usage', c => handleUsage(c.res, c.url)],

  ['GET', '/api/v1/jobs', c => handleJobs(c.res)],
  ['POST', '/api/v1/jobs/retry', c => handleRetryFailed(c.res)],
  ['POST', '/api/v1/jobs/prioritize', c => handlePrioritize(c.req, c.res)],
  ['POST', '/api/v1/jobs/relabel-all', c => handleRelabelAll(c.res)],
  ['POST', '/api/v1/jobs/read-saved', c => handleReadSaved(c.res)],

  ['POST', '/api/v1/imports', c => handleImport(c.req, c.res)],
  ['GET', '/api/v1/export', c => handleExport(c.res)],
  ['GET', '/api/v1/backups', c => handleListBackups(c.res)],
  ['PATCH', '/api/v1/backups', c => handleSetBackups(c.req, c.res)],
  // GET although it makes something: a browser saves a GET straight to disk,
  // where a POST would have to hold the whole library in the page first.
  ['GET', '/api/v1/backups/now', c => handleBackup(c.req, c.res)],
  // A backup's FILENAME; the handler serves it only if it is one the listing
  // produced.
  ['GET', '/api/v1/backups/:name', c => handleDownloadBackup(c.res, c.params.name)],
  ['POST', '/api/v1/restore', c => handleRestore(c.req, c.res)],
  ['POST', '/api/v1/wipe', c => handleWipe(c.req, c.res)],
]

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  // A base of our own, not the Host header. Both are whatever was sent: `GET //`
  // or a Host with a space made this throw, outside the try below and in front of
  // the gate, so anyone who could reach the port could end the process.
  const url = URL.parse(req.url ?? '', 'http://localhost')
  if (!url) return fail(res, 400, 'bad_address', 'That address cannot be read.')
  const p = url.pathname
  const method = req.method ?? ''
  try {
    // Liveness, and the ONLY thing in front of the password gate. The container
    // healthcheck carries no credentials, so a 401 here would have every
    // orchestrator mark the container unhealthy and restart-loop it forever.
    // Deliberately says nothing about the install; /api/v1/status, which reports
    // model config and note counts, stays behind the gate.
    if (method === 'GET' && p === '/api/health') return json(res, 200, { ok: true })
    // The second thing in front of the gate. A mobile app must learn the sign-in
    // method (password or none) before it can sign in, so a 401 here would leave
    // it unable to ask how to authenticate at all. Safe to expose because it only
    // carries API-version and sign-in facts — never counts, nor the server build or anything about the
    // library; /api/v1/items and the rest stay behind the gate.
    if (method === 'GET' && p === '/api/v1/info') return handleInfo(res)
    // Guards every route in the table AND the built app below them, which
    // is why it lives here rather than being repeated per handler. No-op when
    // KOTHAI_PASSWORD is unset.
    if (PASSWORD && (await authGate(req, res, p, { password: PASSWORD }))) return

    const route = match(routes, method, p)
    if (route && route !== 'method') return await route.run({ req, res, url, params: route.params })
    // Below the routes and the gate: a path under /api that no route claims must
    // not fall through to the SPA (GET answered 200 HTML, POST a code-less 405),
    // or a newer app calling a route this server predates, or a script still
    // calling one that has gone, cannot tell that from success.
    if (p.startsWith('/api/') && route !== 'method') return fail(res, 404, 'not_found', 'There is nothing here.')
    if (method === 'GET' && route !== 'method') return await serveStatic(req, res, p)
    fail(res, 405, 'method_not_allowed', 'method not allowed')
  } catch (err) {
    // Too late to say anything: a download given up halfway, or a stream that
    // broke. Writing a second status line threw from in here and ended the process.
    if (res.headersSent) return res.destroy()
    if (err instanceof BadBody) return fail(res, err.code === 'too_large' ? 413 : 400, err.code, err.message)
    console.error('[server] error:', err)
    fail(res, 500, 'internal', (err instanceof Error && err.message) || 'internal error')
  }
}

export function createServer(): Server {
  return http.createServer(handleRequest)
}
