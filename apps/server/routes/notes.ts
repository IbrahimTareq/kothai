import type { IncomingMessage, ServerResponse } from 'node:http'
import { normalizeTags } from '../data/tags.ts'
import * as ai from '../ai/index.ts'
import * as query from '../data/query.ts'
import { boardRows, cardsFor, countPending } from '../core/db/board.ts'
import { canAnswerFrom, deletedSince, itemsChangedSince } from '../core/db/changes.ts'
import { getItem, patchItem, setTags } from '../core/db/items.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { currentRev, libraryId, ownerId, transaction } from '../core/db/open.ts'
import * as spaces from '../core/db/spaces.ts'
import { settled } from '../core/jobs.ts'
import { removeItem } from '../core/remove-item.ts'
import { saveCapture } from '../capture.ts'
import { searchBoard } from '../find/search.ts'
import { json, readBody } from '../lib/http.ts'
import { isInstagramPost } from '../links/instagram.ts'
import { toCard, toNote } from '../note-shape.ts'
import { relabel } from '../understand/requests.ts'
import { writeWords } from '../understand/words.ts'

// readBody hands back `unknown` on purpose — the body is whatever a client
// posted, and an annotation here would be a claim nothing checks at runtime.
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// ---- API handlers ------------------------------------------------------
// Every save returns instantly with heuristic metadata (regex type, derived
// title). The page is fetched, labelled and indexed in the background, and the
// card updates as each lands (`pending` flags it). A failure anywhere just
// leaves the heuristic version; the item itself is never lost.
export async function handleSave(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req)
  const url = ((isRecord(body) ? body.text : '') || '').toString().trim()
  // Links only. The client's detect chip applies this same test, so this is
  // reached only by a client that skipped it.
  if (!ai.isLikelyUrl(url)) {
    return json(res, 400, { error: 'Kothai saves links: paste one starting with https://', code: 'links_only' })
  }

  const note = await saveCapture({ url })
  json(res, 200, { note, aiClassified: false })
}

// One note by id. The client's deep-linked expanded view (/item/<id>) opens
// before any page of the board has loaded, so it asks for just that item.

export function handleGetNote(res: ServerResponse, id: string) {
  const item = getItem(ownerId(), id)
  if (!item) return json(res, 404, { error: 'not found' })
  json(res, 200, { note: toNote(item) })
}

export function handleNotes(res: ServerResponse, url: URL): void {
  const p = url.searchParams
  // Notes deleted on the board but held for Undo (apps/web/app/useHeldDelete.tsx)
  // are still here until the window closes. Counted, they put every offset
  // after them one ahead of the board's, and the page fetched by scrolling
  // showed its first note twice — or brought the deleted one back.
  const exclude = (p.get('exclude') || '').split(',')
  const u = ownerId()
  const q = p.get('q')?.trim()
  const found = q ? searchBoard(u, q) : null
  const all = boardRows(u).filter(i => !exclude.includes(i.id) && (!found || found.has(i.id)))
  const collectionId = p.get('collection')
  const collection = collectionId ? new Set(spaces.get(u, collectionId)?.itemIds || []) : undefined
  // Facets ignore type/source: chips only render on the Everything nav and
  // count within the search-filtered set regardless of the active chip.
  const facetBase = query.applyFilters(all, { collection })
  const matching = query.applyFilters(facetBase, {
    type: p.get('type') || undefined,
    source: p.get('source') || undefined,
  })
  const offset = Math.max(0, parseInt(p.get('offset') || '0', 10) || 0)
  const sorted = p.get('sort') === 'oldest' ? matching.toReversed() : matching
  const page = query.pageOf(sorted, offset, parseInt(p.get('limit') || '120', 10))
  json(res, 200, {
    notes: cardsFor(
      u,
      page.map(i => i.id),
    ).map(toCard),
    total: matching.length,
    offset,
    facets: query.facetsOf(facetBase),
    pendingTotal: countPending(u, exclude),
    rev: currentRev(),
    libraryId: libraryId(),
  })
}

// "What changed since rev X" for the paged client, instead of polling the whole
// list. Another library (a restore or a wipe replaces it) or a rev from before
// the oldest deletion still remembered forces a resync, since the client cannot
// trust a partial answer.
export function handleNotesDelta(res: ServerResponse, url: URL) {
  const p = url.searchParams
  const u = ownerId()
  const since = parseInt(p.get('since') || '0', 10) || 0
  const now = { rev: currentRev(), libraryId: libraryId(), pendingTotal: countPending(u) }
  if (p.get('library') !== now.libraryId || !canAnswerFrom(since)) return json(res, 200, { resync: true, ...now })
  json(res, 200, { ...now, notes: itemsChangedSince(u, since).map(toCard), deleted: deletedSince(u, since) })
}

// Fetch (once) the carousel slides of an Instagram post, when the expanded view
// opens it (see fetchSlides in understand/fetch.ts for why not in bulk). Always
// answers with the current note, so a single-image post or a failed scrape just
// comes back deck-less rather than erroring; the view keeps showing its single
// thumbnail either way.
export async function handleNoteSlides(res: ServerResponse, id: string): Promise<void> {
  const u = ownerId()
  const item = getItem(u, id)
  if (!item) return json(res, 404, { error: 'not found' })
  if (!item.slidesCheckedAt && item.url && isInstagramPost(item.url)) {
    queue(u, id, 'slides', { priority: PRIORITY.waitedFor, reason: 'save' })
    await settled(id, 'slides')
  }
  json(res, 200, { note: toNote(getItem(u, id) ?? item) })
}

// Patch user-editable fields of a note (tags + free-form "mind note"). Used by
// the expanded item view. Only these two fields are writable from the client.
export async function handleUpdateNote(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const body = await readBody(req)
  const { tags, mindNote } = isRecord(body) ? body : {}
  if (!Array.isArray(tags) && typeof mindNote !== 'string') return json(res, 400, { error: 'nothing to update' })
  const u = ownerId()
  const item = transaction(() => {
    if (Array.isArray(tags)) setTags(u, id, normalizeTags(tags, { max: 40 }), { edited: true })
    if (typeof mindNote === 'string') patchItem(u, id, { note: mindNote.slice(0, 4000) })
    // Both are searched, so the index follows the edit.
    writeWords(u, id)
    queue(u, id, 'index', { priority: PRIORITY.edit, reason: 'tag-edit' })
    return getItem(u, id)
  })
  if (!item) return json(res, 404, { error: 'note not found' })
  json(res, 200, { note: toNote(item) })
}

// Label one note again, discarding its current tags: the "Re-tag" button in
// the item's detail view.
export function handleRetagNote(res: ServerResponse, id: string) {
  const item = relabel(ownerId(), id)
  if (!item) return json(res, 404, { error: 'note not found' })
  json(res, 200, { note: toNote(item) })
}

export async function handleDeleteNote(res: ServerResponse, id: string): Promise<void> {
  const ok = await removeItem(ownerId(), id)
  return json(res, ok ? 200 : 404, { ok })
}
