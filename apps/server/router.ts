import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import http from 'node:http'
import { BadBody, fail, json, serveStatic } from './lib/http.ts'
import { PASSWORD } from './config.ts'
import { authGate } from './routes/auth.ts'
import {
  handleSave,
  handleNotes,
  handleNotesDelta,
  handleGetNote,
  handleNoteSlides,
  handleUpdateNote,
  handleDeleteNote,
  handleRetagNote,
} from './routes/notes.ts'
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
  handleCollections,
  handleCreateCollection,
  handleUpdateCollection,
  handleAddItem,
  handleRemoveItem,
  handleDeleteCollection,
} from './routes/collections.ts'
import { handleStatus } from './routes/status.ts'
import { handleChanges, handleInfo, handleNotesPage, handleSaveV1, handleSpaces } from './routes/v1.ts'
import {
  handleGetSettings,
  handleSaveSettings,
  handleSetup,
  handleSetupEndpoint,
  handleSaveEndpoint,
  handleClearEndpoint,
} from './routes/settings.ts'
import {
  handleBacklog,
  handleEnrichBacklog,
  handlePrioritize,
  handleRetagAll,
  handleRetryFailed,
} from './routes/enrich.ts'
import { match } from './routes/match.ts'
import type { Route } from './routes/match.ts'
import { handleSetupTest } from './routes/setup-test.ts'
import { handleGetTelegram, handleSaveTelegram, handleClearTelegram } from './routes/telegram.ts'

// Every route but the two that answer before the password gate (below).
export const routes: Route[] = [
  ['POST', '/api/save', c => handleSave(c.req, c.res)],
  ['POST', '/api/v1/save', c => handleSaveV1(c.req, c.res)],
  ['GET', '/api/notes', c => handleNotes(c.res, c.url)],
  ['GET', '/api/notes/delta', c => handleNotesDelta(c.res, c.url)],
  ['GET', '/api/notes/:id', c => handleGetNote(c.res, c.params.id)],
  ['PATCH', '/api/notes/:id', c => handleUpdateNote(c.req, c.res, c.params.id)],
  ['DELETE', '/api/notes/:id', c => handleDeleteNote(c.res, c.params.id)],
  ['POST', '/api/notes/:id/retag', c => handleRetagNote(c.res, c.params.id)],
  ['POST', '/api/notes/:id/slides', c => handleNoteSlides(c.res, c.params.id)],
  ['GET', '/api/duplicates', c => handleDuplicates(c.res)],
  ['GET', '/api/v1/notes', c => handleNotesPage(c.res, c.url)],
  ['GET', '/api/v1/spaces', c => handleSpaces(c.res)],
  ['GET', '/api/v1/changes', c => handleChanges(c.res, c.url)],

  ['GET', '/api/collections', c => handleCollections(c.res)],
  ['POST', '/api/collections', c => handleCreateCollection(c.req, c.res)],
  ['PATCH', '/api/collections/:id', c => handleUpdateCollection(c.req, c.res, c.params.id)],
  ['DELETE', '/api/collections/:id', c => handleDeleteCollection(c.res, c.params.id)],
  ['POST', '/api/collections/:id/items', c => handleAddItem(c.req, c.res, c.params.id)],
  ['DELETE', '/api/collections/:id/items/:itemId', c => handleRemoveItem(c.res, c.params.id, c.params.itemId)],

  // Labelled for the Settings usage panel (ai/usage.ts). Background work
  // carries its own label, on its job.
  ['POST', '/api/ask', c => withTrigger('ask', () => handleAsk(c.req, c.res))],
  ['GET', '/api/chats', c => handleChats(c.res, c.url.searchParams)],
  ['GET', '/api/chats/:id', c => handleChat(c.res, c.params.id)],
  ['PATCH', '/api/chats/:id', c => handleRenameChat(c.req, c.res, c.params.id)],
  ['DELETE', '/api/chats/:id', c => handleDeleteChat(c.res, c.params.id)],

  ['GET', '/api/status', c => handleStatus(c.res)],
  ['GET', '/api/settings', c => handleGetSettings(c.res)],
  ['POST', '/api/settings', c => handleSaveSettings(c.req, c.res)],
  ['POST', '/api/settings/endpoint', c => handleSaveEndpoint(c.req, c.res)],
  ['DELETE', '/api/settings/endpoint', c => handleClearEndpoint(c.req, c.res)],
  ['POST', '/api/setup', c => handleSetup(c.req, c.res)],
  ['POST', '/api/setup/test', c => handleSetupTest(c.req, c.res)],
  ['POST', '/api/setup/endpoint', c => handleSetupEndpoint(c.req, c.res)],
  ['GET', '/api/telegram', c => handleGetTelegram(c.res)],
  ['POST', '/api/telegram', c => handleSaveTelegram(c.req, c.res)],
  ['DELETE', '/api/telegram', c => handleClearTelegram(c.res)],
  ['GET', '/api/capture-token', c => handleGetCaptureToken(c.res)],
  ['POST', '/api/capture-token', c => handleCreateCaptureToken(c.res)],
  ['DELETE', '/api/capture-token', c => handleClearCaptureToken(c.res)],
  ['GET', '/api/usage', c => handleUsage(c.res, c.url)],

  ['GET', '/api/enrich/backlog', c => handleBacklog(c.res)],
  ['POST', '/api/enrich/backlog', c => handleEnrichBacklog(c.res)],
  ['POST', '/api/enrich/retry', c => handleRetryFailed(c.res)],
  ['POST', '/api/enrich/prioritize', c => handlePrioritize(c.req, c.res)],
  ['POST', '/api/enrich/retag-all', c => handleRetagAll(c.res)],

  ['POST', '/api/import', c => handleImport(c.req, c.res)],
  ['GET', '/api/export', c => handleExport(c.res)],
  ['GET', '/api/backup', c => handleBackup(c.req, c.res)],
  ['POST', '/api/restore', c => handleRestore(c.req, c.res)],
  ['GET', '/api/backups', c => handleListBackups(c.res)],
  ['PATCH', '/api/backups', c => handleSetBackups(c.req, c.res)],
  // A backup's FILENAME; the handler serves it only if it is one the listing
  // produced.
  ['GET', '/api/backups/:name', c => handleDownloadBackup(c.res, c.params.name)],
  ['POST', '/api/wipe', c => handleWipe(c.req, c.res)],
]

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  const url = new URL(req.url ?? '', `http://${req.headers.host}`)
  const p = url.pathname
  const method = req.method ?? ''
  try {
    // Liveness, and the ONLY thing in front of the password gate. The container
    // healthcheck carries no credentials, so a 401 here would have every
    // orchestrator mark the container unhealthy and restart-loop it forever.
    // Deliberately says nothing about the install; /api/status, which reports
    // model config and note counts, stays behind the gate.
    if (method === 'GET' && p === '/api/health') return json(res, 200, { ok: true })
    // The second thing in front of the gate. A mobile app must learn the sign-in
    // method (password or none) before it can sign in, so a 401 here would leave
    // it unable to ask how to authenticate at all. Safe to expose because it only
    // carries API-version and sign-in facts — never counts, nor the server build or anything about the
    // library; /api/v1/notes and the rest stay behind the gate.
    if (method === 'GET' && p === '/api/v1/info') return handleInfo(res)
    // Guards every route in the table AND the static/uploads fallthrough, which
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
    if (err instanceof BadBody) return fail(res, err.code === 'too_large' ? 413 : 400, err.code, err.message)
    console.error('[server] error:', err)
    fail(res, 500, 'internal', (err instanceof Error && err.message) || 'internal error')
  }
}

export function createServer(): Server {
  return http.createServer(handleRequest)
}
