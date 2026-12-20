import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Changes, Info, NotesPage, SaveResponse, Space, SpacesList } from '@kothai/api'
import { PASSWORD } from '../config.ts'
import * as ai from '../ai/index.ts'
import { canAnswerFrom, deletedSince, itemsChangedSince } from '../core/db/changes.ts'
import { boardRows, cardsFor } from '../core/db/board.ts'
import { currentRev, libraryId, ownerId } from '../core/db/open.ts'
import * as spaces from '../core/db/spaces.ts'
import { saveCapture } from '../capture.ts'
import { json, readBody } from '../lib/http.ts'
import { toCard } from '../note-shape.ts'
import { decodeCursor, encodeCursor } from './v1-cursor.ts'

// Not imported from @kothai/api: that is a runtime value, and the runtime image
// carries no packages/ source, so the import would crash the server on boot.
// test/server/routes/v1-info.test.ts pins this to the package's API_VERSION.
const API_VERSION = 1
const MIN_CLIENT_VERSION = 1

// No build version here: this route answers strangers before the gate, and the
// install's exact version is fingerprinting they do not need.
export function handleInfo(res: ServerResponse): void {
  const info: Info = {
    apiVersion: API_VERSION,
    minClientVersion: MIN_CLIENT_VERSION,
    signIn: PASSWORD ? ['password'] : ['none'],
    cloud: false,
  }
  json(res, 200, info)
}

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 200

interface NotesCursor {
  createdAt: string
  id: string
}

function isNotesCursor(c: Partial<NotesCursor> | null): c is NotesCursor {
  return typeof c?.createdAt === 'string' && typeof c.id === 'string'
}

// Newest first by createdAt, ties by id DESC. A keyset needs a total order, and
// createdAt alone has ties (a bulk import stamps many notes in one millisecond):
// a page boundary inside a tie would skip or repeat notes. This differs from
// /api/notes, which breaks ties by insertion order; offsets tolerate
// that, a cursor cannot.
const newerFirst = (a: NotesCursor, b: NotesCursor) =>
  a.createdAt === b.createdAt ? (a.id === b.id ? 0 : a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1

export function handleNotesPage(res: ServerResponse, url: URL): void {
  const p = url.searchParams
  const raw = p.get('cursor')
  const decoded = raw === null ? null : decodeCursor<Partial<NotesCursor>>(raw)
  const after = isNotesCursor(decoded) ? decoded : null
  if (raw !== null && !after) {
    json(res, 400, { error: 'bad cursor', code: 'bad_cursor' })
    return
  }
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(p.get('limit') || '', 10) || DEFAULT_LIMIT))
  // A stale cached space id must read as gone, not as an empty page.
  const spaceId = p.get('space')
  const u = ownerId()
  const space = spaceId ? spaces.get(u, spaceId) : null
  if (spaceId && !space) {
    json(res, 404, { error: 'space not found', code: 'not_found' })
    return
  }
  const members = space ? new Set(space.itemIds) : null
  const rows = boardRows(u)
    .filter(i => !members || members.has(i.id))
    .sort(newerFirst)
  const rest = after ? rows.filter(n => newerFirst(after, n) < 0) : rows
  const page = rest.slice(0, limit)
  const last = page[page.length - 1]
  const body: NotesPage = {
    notes: cardsFor(
      u,
      page.map(i => i.id),
    ).map(toCard),
    next: rest.length > limit ? encodeCursor({ createdAt: last.createdAt, id: last.id } satisfies NotesCursor) : null,
  }
  json(res, 200, body)
}

// The space list, shared by /api/v1/spaces and the change feed.
const allSpaces = (u: string): Space[] =>
  spaces.all(u).map(c => ({
    id: c.id,
    name: c.name,
    ...(c.parentId ? { parentId: c.parentId } : {}),
    count: c.count,
    createdAt: c.createdAt,
  }))

export function handleSpaces(res: ServerResponse): void {
  const body: SpacesList = { spaces: allSpaces(ownerId()) }
  json(res, 200, body)
}

interface ChangesCursor {
  library: string
  rev: number
  spacesRev: number
}

function isChangesCursor(c: Partial<ChangesCursor> | null): c is ChangesCursor {
  return typeof c?.library === 'string' && Number.isInteger(c.rev) && Number.isInteger(c.spacesRev)
}

// The offline cache's sync feed; /api/notes/delta's twin (see its comment). A
// cursor from another library (a restore or a wipe replaced it) or from before
// the oldest deletion still remembered answers resync, since the client cannot
// trust a partial answer. One from before a restart is still good. No `since`
// is also a resync: that is how a client gets its first cursor.
export function handleChanges(res: ServerResponse, url: URL): void {
  const raw = url.searchParams.get('since')
  const u = ownerId()
  const library = libraryId()
  const spacesRev = spaces.spacesRev(u)
  const cursor = encodeCursor({ library, rev: currentRev(), spacesRev } satisfies ChangesCursor)
  const resync: Changes = { resync: true, cursor }
  if (raw === null) {
    json(res, 200, resync)
    return
  }
  const since = decodeCursor<Partial<ChangesCursor>>(raw)
  if (!isChangesCursor(since)) {
    json(res, 400, { error: 'bad cursor', code: 'bad_cursor' })
    return
  }
  if (since.library !== library || !canAnswerFrom(since.rev)) {
    json(res, 200, resync)
    return
  }
  const body: Changes = {
    cursor,
    notes: itemsChangedSince(u, since.rev).map(toCard),
    deleted: deletedSince(u, since.rev),
    // The full list, not a diff: counts and covers shift with membership, so a
    // per-space delta would be as large as the list for a typical library.
    ...(since.spacesRev !== spacesRev ? { spaces: allSpaces(u) } : {}),
  }
  json(res, 200, body)
}

// The share extension's save: /api/save with a note alongside the link. Same
// refusals as /api/save, in the same words, so a client can share one error path.
export async function handleSaveV1(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Only the parse failure is caught: an oversized body destroys the socket
  // before any answer could be written, so there is nothing to send for it.
  const body = await readBody(req).catch(() => undefined)
  if (body === undefined) return json(res, 400, { error: 'invalid JSON body', code: 'bad_json' })
  const { url, note } = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const link = typeof url === 'string' ? url.trim() : ''
  if (!ai.isLikelyUrl(link)) {
    return json(res, 400, { error: 'Kothai saves links: paste one starting with https://', code: 'links_only' })
  }
  const saved = await saveCapture({ url: link, mindNote: typeof note === 'string' ? note : undefined })
  const out: SaveResponse = { note: saved }
  json(res, 200, out)
}
