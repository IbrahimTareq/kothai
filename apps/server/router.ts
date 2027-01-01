import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import http from 'node:http'
import path from 'node:path'
import { BadBody, fail, json, serveStatic } from './lib/http.ts'
import { setupCode, setupNeeded, whoIs } from './accounts/index.ts'
import { signInPage } from './accounts/pages.ts'
import type { Door } from './accounts/pages.ts'
import {
  handleChangePassword,
  handleCreateKey,
  handleJoin,
  handleKeys,
  handleNewPhoneCode,
  handleRemoveKey,
  handleSetPassword,
  handleSetup,
  handleSignIn,
  handleSignOut,
  handleUsePhoneCode,
} from './routes/account.ts'
import { handleCancelInvite, handleInvite, handleMembers, handleRemoveMember } from './routes/members.ts'
import {
  handleDeleteItem,
  handleItem,
  handleItems,
  handleItemSlides,
  handleOpened,
  handleRelabelItem,
  handleSaveItem,
  handleTranscribe,
  handleSimilar,
  handleUpdateItem,
} from './routes/items.ts'
import { handleAddHighlight, handleRemoveHighlight } from './routes/annotations.ts'
import { handleBringBack, handleHideBringBack } from './routes/bring-back.ts'
import { handleChanges } from './routes/changes.ts'
import { handleDeclutter, handleNextPile, handleUndoDeclutter } from './routes/declutter.ts'
import { handleFile } from './routes/files.ts'
import { handleLook, handleSetFound } from './routes/found.ts'
import { handleImport } from './routes/import.ts'
import { handleEmptyTrash, handleRestoreItem, handleTrash } from './routes/trash.ts'
import { handleUsage } from './routes/usage.ts'
import { handleExport } from './routes/export.ts'
import { handleBackup, handleRestore } from './routes/backup.ts'
import { handleListBackups, handleSetBackups, handleDownloadBackup } from './routes/backups.ts'
import { handleWipe } from './routes/wipe.ts'
import { handleUndoFiled } from './routes/ask-file.ts'
import { handleAsk } from './routes/ask.ts'
import { handleMcp } from './routes/mcp.ts'
import { withTrigger } from './ai/usage.ts'
import { handleChats, handleChat, handleRenameChat, handleDeleteChat } from './routes/chats.ts'
import {
  handleAddToSpace,
  handleCreateSpace,
  handleDeleteSpace,
  handleRemoveFromSpace,
  handleSortSpaces,
  handleSpaceSort,
  handleSpaces,
  handleUndoSort,
  handleUpdateSpace,
} from './routes/spaces.ts'
import { handleInfo, handleStatus } from './routes/status.ts'
import {
  handleGetSettings,
  handleSaveSettings,
  handleConnectAi,
  handleFindOllama,
  handleClearEndpoint,
} from './routes/settings.ts'
import { handleJobs, handlePrioritize, handleReadSaved, handleRelabelAll, handleRetryFailed } from './routes/jobs.ts'
import { match } from './routes/match.ts'
import type { OpenRoute, Route } from './routes/match.ts'

// The ways in, answered with nobody signed in. Kept short on purpose:
// test/server/router-gate.test.ts fixes what is here, so nothing joins it by accident.
export const open: OpenRoute[] = [
  ['POST', '/api/v1/setup', c => handleSetup(c.req, c.res)],
  ['POST', '/api/v1/sessions', c => handleSignIn(c.req, c.res)],
  ['POST', '/api/v1/password', c => handleSetPassword(c.req, c.res)],
  ['POST', '/api/v1/phone-codes/use', c => handleUsePhoneCode(c.req, c.res)],
  ['POST', '/api/v1/invites/accept', c => handleJoin(c.req, c.res)],
  // Signed in or not: a reset link opened in a browser that is still signed in
  // must still set the password.
  ['GET', '/reset', c => page(c.res, setupNeeded() ? door() : 'reset')],
  // An invitation, signed in or not, as above.
  ['GET', '/join', c => page(c.res, setupNeeded() ? door() : 'join')],
  // Where a phone's camera lands from the connect code. The same page for
  // everyone: it reads and changes nothing here, and a phone is rarely signed in.
  ['GET', '/connect', c => page(c.res, 'phone')],
]

// Every other route, behind the gate (below).
export const routes: Route[] = [
  ['DELETE', '/api/v1/sessions/current', c => handleSignOut(c.who, c.req, c.res)],
  ['PUT', '/api/v1/account/password', c => handleChangePassword(c.who, c.req, c.res)],
  ['GET', '/api/v1/members', c => handleMembers(c.userId, c.res), 'owner'],
  ['DELETE', '/api/v1/members/:id', c => handleRemoveMember(c.userId, c.res, c.params.id), 'owner'],
  ['POST', '/api/v1/invites', c => handleInvite(c.userId, c.res), 'owner'],
  ['DELETE', '/api/v1/invites/:id', c => handleCancelInvite(c.userId, c.res, c.params.id), 'owner'],
  ['GET', '/api/v1/keys', c => handleKeys(c.who.accountId, c.res)],
  ['POST', '/api/v1/keys', c => handleCreateKey(c.who.accountId, c.req, c.res)],
  ['DELETE', '/api/v1/keys/:id', c => handleRemoveKey(c.who.accountId, c.res, c.params.id)],
  ['POST', '/api/v1/phone-codes', c => handleNewPhoneCode(c.who.accountId, c.res)],

  ['GET', '/api/v1/items', c => handleItems(c.userId, c.res, c.url)],
  ['POST', '/api/v1/items', c => handleSaveItem(c.who, c.req, c.res)],
  // Above :id, which would take it for an item's.
  ['GET', '/api/v1/items/similar', c => withTrigger('search', () => handleSimilar(c.userId, c.res, c.url))],
  ['GET', '/api/v1/items/:id', c => handleItem(c.userId, c.res, c.params.id, c.url)],
  ['PATCH', '/api/v1/items/:id', c => handleUpdateItem(c.userId, c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/items/:id', c => handleDeleteItem(c.userId, c.res, c.params.id)],
  [
    'POST',
    '/api/v1/items/:id/relabel',
    c => handleRelabelItem(c.userId, c.res, c.params.id, c.url.searchParams.has('afresh')),
  ],
  ['POST', '/api/v1/items/:id/transcribe', c => handleTranscribe(c.userId, c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/look', c => handleLook(c.userId, c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/slides', c => handleItemSlides(c.userId, c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/opened', c => handleOpened(c.userId, c.res, c.params.id)],
  ['POST', '/api/v1/items/:id/highlights', c => handleAddHighlight(c.userId, c.req, c.res, c.params.id)],
  [
    'DELETE',
    '/api/v1/items/:id/highlights/:hid',
    c => handleRemoveHighlight(c.userId, c.res, c.params.id, c.params.hid),
  ],
  ['DELETE', '/api/v1/items/:id/found/:fid', c => handleSetFound(c.userId, c.res, c.params.id, c.params.fid, true)],
  [
    'POST',
    '/api/v1/items/:id/found/:fid/restore',
    c => handleSetFound(c.userId, c.res, c.params.id, c.params.fid, false),
  ],
  ['GET', '/api/v1/files/:id', c => handleFile(c.who.accountId, c.req, c.res, c.params.id)],
  ['GET', '/api/v1/changes', c => handleChanges(c.userId, c.res, c.url)],
  ['GET', '/api/v1/trash', c => handleTrash(c.userId, c.res)],
  ['POST', '/api/v1/trash/:id/restore', c => handleRestoreItem(c.userId, c.res, c.params.id)],
  ['DELETE', '/api/v1/trash', c => handleEmptyTrash(c.userId, c.res, c.url.searchParams), 'owner'],
  ['GET', '/api/v1/declutter', c => handleNextPile(c.userId, c.res, c.url.searchParams)],
  ['POST', '/api/v1/declutter', c => handleDeclutter(c.userId, c.req, c.res)],
  ['POST', '/api/v1/declutter/undo', c => handleUndoDeclutter(c.userId, c.req, c.res)],
  ['GET', '/api/v1/bring-back', c => handleBringBack(c.userId, c.res)],
  ['POST', '/api/v1/bring-back/hide', c => handleHideBringBack(c.userId, c.req, c.res)],

  ['GET', '/api/v1/spaces', c => handleSpaces(c.userId, c.res)],
  ['POST', '/api/v1/spaces', c => handleCreateSpace(c.userId, c.req, c.res)],
  ['GET', '/api/v1/spaces/sort', c => handleSpaceSort(c.userId, c.res)],
  ['POST', '/api/v1/spaces/sort', c => handleSortSpaces(c.userId, c.res)],
  ['POST', '/api/v1/spaces/sort/undo', c => handleUndoSort(c.userId, c.res)],
  ['PATCH', '/api/v1/spaces/:id', c => handleUpdateSpace(c.userId, c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/spaces/:id', c => handleDeleteSpace(c.userId, c.res, c.params.id)],
  ['PUT', '/api/v1/spaces/:id/items/:itemId', c => handleAddToSpace(c.userId, c.res, c.params.id, c.params.itemId)],
  [
    'DELETE',
    '/api/v1/spaces/:id/items/:itemId',
    c => handleRemoveFromSpace(c.userId, c.res, c.params.id, c.params.itemId),
  ],

  // Labelled for the Settings usage panel (ai/usage.ts). Background work
  // carries its own label, on its job.
  ['POST', '/api/v1/ask', c => withTrigger('ask', () => handleAsk(c.who, c.req, c.res))],
  ['POST', '/api/v1/ask/filed/:id/undo', c => handleUndoFiled(c.who, c.res, c.params.id)],
  // The connector, for an mcp key (the gate above). The token in the path is
  // read by the gate alone; the user is the one it signed in, never the segment.
  // Labelled search: its query embed and re-rank were counted under nothing.
  ['POST', '/mcp', c => withTrigger('search', () => handleMcp(c.userId, c.req, c.res))],
  ['POST', '/mcp/:token', c => withTrigger('search', () => handleMcp(c.userId, c.req, c.res))],
  ['GET', '/api/v1/chats', c => handleChats(c.who.accountId, c.res, c.url.searchParams)],
  ['GET', '/api/v1/chats/:id', c => handleChat(c.who.accountId, c.res, c.params.id)],
  ['PATCH', '/api/v1/chats/:id', c => handleRenameChat(c.who.accountId, c.req, c.res, c.params.id)],
  ['DELETE', '/api/v1/chats/:id', c => handleDeleteChat(c.who.accountId, c.res, c.params.id)],

  ['GET', '/api/v1/status', c => handleStatus(c.who, c.res)],
  ['GET', '/api/v1/settings', c => handleGetSettings(c.userId, c.res), 'owner'],
  ['PATCH', '/api/v1/settings', c => handleSaveSettings(c.userId, c.req, c.res), 'owner'],
  ['PUT', '/api/v1/settings/ai', c => handleConnectAi(c.userId, c.req, c.res), 'owner'],
  ['DELETE', '/api/v1/settings/ai', c => handleClearEndpoint(c.userId, c.req, c.res), 'owner'],
  ['GET', '/api/v1/settings/ai/ollama', c => handleFindOllama(c.res), 'owner'],
  ['GET', '/api/v1/usage', c => handleUsage(c.userId, c.res, c.url), 'owner'],

  ['GET', '/api/v1/jobs', c => handleJobs(c.userId, c.res)],
  ['POST', '/api/v1/jobs/retry', c => handleRetryFailed(c.userId, c.res)],
  ['POST', '/api/v1/jobs/prioritize', c => handlePrioritize(c.userId, c.req, c.res)],
  ['POST', '/api/v1/jobs/relabel-all', c => handleRelabelAll(c.userId, c.res), 'owner'],
  ['POST', '/api/v1/jobs/read-saved', c => handleReadSaved(c.userId, c.res, c.url.searchParams.has('old')), 'owner'],

  ['POST', '/api/v1/imports', c => handleImport(c.userId, c.req, c.res)],
  ['GET', '/api/v1/export', c => handleExport(c.userId, c.res), 'owner'],
  ['GET', '/api/v1/backups', c => handleListBackups(c.userId, c.res), 'owner'],
  ['PATCH', '/api/v1/backups', c => handleSetBackups(c.userId, c.req, c.res), 'owner'],
  // GET although it makes something: a browser saves a GET straight to disk,
  // where a POST would have to hold the whole library in the page first.
  ['GET', '/api/v1/backups/now', c => handleBackup(c.req, c.res), 'owner'],
  // A backup's FILENAME; the handler serves it only if it is one the listing
  // produced.
  ['GET', '/api/v1/backups/:name', c => handleDownloadBackup(c.res, c.params.name), 'owner'],
  ['POST', '/api/v1/restore', c => handleRestore(c.userId, c.req, c.res), 'owner'],
  ['POST', '/api/v1/wipe', c => handleWipe(c.userId, c.req, c.res), 'owner'],
]

// A refused body is a 400 unless it has a status of its own.
const STATUS: Partial<Record<BadBody['code'], number>> = { too_large: 413, heic: 415, unsupported_file: 415 }

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const PREFLIGHTED = ['application/json', 'application/octet-stream']
const isPreflighted = (req: IncomingMessage) => {
  const type = (req.headers['content-type'] || '').toLowerCase()
  return PREFLIGHTED.some(t => type.startsWith(t))
}
// The sign-in page's only dependency. Font files carry no data, and the
// alternative is a gate that renders in a fallback face on a design-led app.
const PUBLIC_ASSET = /^\/vendor\/fonts\//
// A path the SPA would route client-side (no file extension), as opposed to an
// asset request. Serving sign-in HTML in answer to a request for a .js bundle
// surfaces as a syntax error in the console instead of a sign-in form.
const isNavigation = (p: string) => !p.startsWith('/api/') && !path.extname(p)

// Nobody is signed in: the font passes, a page gets the way in, anything else a 401.
async function refuse(req: IncomingMessage, res: ServerResponse, p: string): Promise<void> {
  if (req.method === 'GET' && PUBLIC_ASSET.test(p)) return serveStatic(req, res, p)
  if (req.method !== 'GET' || !isNavigation(p)) return fail(res, 401, 'auth_required', 'Sign in to continue.')
  page(res, door())
}

const door = (): Door => (!setupNeeded() ? 'sign-in' : setupCode() ? 'setup' : 'upgrade')

function page(res: ServerResponse, door: Door): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(signInPage(door))
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  // A base of our own, not the Host header. Both are whatever was sent: `GET //`
  // or a Host with a space made this throw, outside the try below and in front of
  // the gate, so anyone who could reach the port could end the process.
  const url = URL.parse(req.url ?? '', 'http://localhost')
  if (!url) return fail(res, 400, 'bad_address', 'That address cannot be read.')
  const p = url.pathname
  const method = req.method ?? ''
  try {
    // Liveness, in front of the sign-in gate. The container
    // healthcheck carries no credentials, so a 401 here would have every
    // orchestrator mark the container unhealthy and restart-loop it forever.
    // Deliberately says nothing about the install; /api/v1/status, which reports
    // model config and note counts, stays behind the gate.
    if (method === 'GET' && p === '/api/health') return json(res, 200, { ok: true })
    // Also in front of the gate. A mobile app must learn the sign-in method
    // before it can sign in, so a 401 here would leave
    // it unable to ask how to authenticate at all. Safe to expose because it only
    // carries API-version and sign-in facts — never counts, nor the server build or anything about the
    // library; /api/v1/items and the rest stay behind the gate.
    if (method === 'GET' && p === '/api/v1/info') return handleInfo(res)
    // CSRF, before anything else so it covers signing in too. SameSite=Lax on
    // the cookie blocks the cross-SITE case, but "site" ignores the port — a
    // page on http://localhost:3000 is same-site with a Kothai on :5173 and its
    // cookie would ride along. Neither type is CORS-safelisted, so requiring one
    // forces a preflight, which nothing here answers, and an HTML form cannot
    // send either. octet-stream is a restore's backup archive.
    if (MUTATIONS.has(method) && !isPreflighted(req))
      return fail(res, 415, 'content_type_required', 'Requests that change data must be sent as application/json.')
    const opening = match(open, method, p)
    if (opening && opening !== 'method') return await opening.run({ req, res, url, params: opening.params })

    // Guards every route in the table AND the built app below them, which
    // is why it lives here rather than being repeated per handler.
    // The secret address: the token is the path's one segment after /mcp, and
    // read from no other path, or any route taking an :id would accept a key
    // in its place. whoIs takes it only from an mcp key.
    const pathToken = /^\/mcp\/([^/]+)$/.exec(p)?.[1]
    const who = whoIs(req, undefined, pathToken)
    if (!who) return refuse(req, res, p)
    if (who.renew) res.setHeader('Set-Cookie', who.renew)
    // A save-only key opens this one route and no other. A key pasted into a
    // Shortcut or a script can leak, and a leak should cost junk items and
    // disk — up to 200 MB a request since audio is saved, for as long as the
    // key is not deleted — not the library itself: it cannot read, export,
    // wipe, or reach /api/v1/keys to mint a full one. One fixed route, not an
    // allowlist: a list is what goes stale when a route is added.
    if (who.scope === 'save' && !(method === 'POST' && p === '/api/v1/items'))
      return fail(
        res,
        401,
        'auth_required',
        'This key can only save links, notes and files, with POST /api/v1/items. It cannot read anything.',
      )
    // An mcp key opens the connector and no other route. It sits in an
    // assistant's settings or in an address pasted into claude.ai, so a leak
    // should cost what the connector can do (search and read), never a write, a
    // wipe, or a full key minted at /api/v1/keys. A save key cannot reach /mcp:
    // the rule above already refuses it everything but saving.
    // By address, not method: only POST is routed there, so the rest get the
    // table's 405. Streamable HTTP asks that of a server without a GET stream,
    // and the 401 they got, to the SDK client's GET after `initialize`, can
    // send a client with OAuth support off to sign in.
    if (who.scope === 'mcp' && !(p === '/mcp' || pathToken !== undefined))
      return fail(res, 401, 'auth_required', 'This key is for an assistant, at POST /mcp. It opens nothing else.')

    const route = match(routes, method, p)
    // What the owner keeps when they invite someone: the AI account that pays,
    // and everything that hands over or destroys the whole library at once.
    // 403, not 401: the apps take a 401 to mean signed out.
    if (route && route !== 'method' && route.only === 'owner' && who.accountId !== who.userId)
      return fail(res, 403, 'owner_only', 'Only the owner of this Kothai can do this.')
    if (route && route !== 'method')
      return await route.run({ req, res, url, params: route.params, who, userId: who.userId })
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
    if (err instanceof BadBody) return fail(res, STATUS[err.code] ?? 400, err.code, err.message)
    console.error('[server] error:', err)
    fail(res, 500, 'internal', (err instanceof Error && err.message) || 'internal error')
  }
}

export function createServer(): Server {
  return http.createServer(handleRequest)
}
