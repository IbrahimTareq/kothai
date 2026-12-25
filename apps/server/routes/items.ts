import type { ItemDetail, ItemsPage, Saved, SimilarPage } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isLikelyUrl } from '../ai/normalise.ts'
import type { Who } from '../accounts/index.ts'
import { saveCapture } from '../capture.ts'
import type { SaveInput } from '../capture.ts'
import { boardRows, cardsFor, countPending } from '../core/db/board.ts'
import type { BoardRow } from '../core/db/board.ts'
import { markOpened } from '../core/db/declutter.ts'
import { readOnOpening } from '../understand/next-step.ts'
import { passagesOf } from '../core/db/passages.ts'
import { getItem, patchItem, setTags } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { libraryId, transaction } from '../core/db/open.ts'
import * as spaces from '../core/db/spaces.ts'
import { trashItem } from '../core/db/trash.ts'
import { settled } from '../core/jobs.ts'
import * as query from '../data/query.ts'
import { normalizeTags } from '../data/tags.ts'
import { queryMeaning } from '../find/query.ts'
import { search } from '../find/search.ts'
import { BadBody, fail, json, readBodyAs } from '../lib/http.ts'
import { receiveFile } from '../lib/upload.ts'
import { isInstagramPost } from '../lib/ytdlp.ts'
import { relabel } from '../understand/requests.ts'
import { askForTranscript } from '../understand/transcribe.ts'
import { writeWords } from '../understand/words.ts'
import { changesCursor } from './changes.ts'
import { decodeCursor, encodeCursor } from './cursor.ts'
import { toDetail, toItem } from './wire.ts'

const DEFAULT_LIMIT = 120
const MAX_LIMIT = 500

// The last item of a page, by what the board is ordered on rather than by its
// id, so that the next page is right even if that item has been deleted since.
// `library` because a restore replaces everything: the same place in another
// library would be a page of cards that don't follow the ones on screen.
interface After extends Pick<BoardRow, 'createdAt' | 'seq'> {
  library: string
}
const isAfter = (c: Partial<After> | null): c is After =>
  typeof c?.createdAt === 'string' && Number.isInteger(c.seq) && c.library === libraryId()

const isOlder = (a: After | BoardRow, b: After | BoardRow) =>
  a.createdAt === b.createdAt ? a.seq < b.seq : a.createdAt < b.createdAt

// The items a board request is looking at, before its words and its chips. Null
// when its space has gone: that must read as gone, not as an empty page.
function viewOf(userId: string, p: URLSearchParams): { rows: BoardRow[]; exclude: string[] } | null {
  const spaceId = p.get('space')
  const space = spaceId ? spaces.get(userId, spaceId) : null
  if (spaceId && !space) return null
  // Items deleted on the board but held for Undo (apps/web/app/useItemWrites.tsx)
  // are still here until the window closes. Left in, they came back with the
  // next page, and the total counted them.
  const exclude = (p.get('exclude') || '').split(',')
  const members = space && new Set(space.itemIds)
  const rows = boardRows(userId, p.has('tag') || p.has('choices')).filter(
    i => !exclude.includes(i.id) && (!members || members.has(i.id)),
  )
  return { rows, exclude }
}

const chips = (p: URLSearchParams) => ({
  type: p.get('type') || undefined,
  source: p.get('source') || undefined,
  when: p.get('when') || undefined,
  tag: p.get('tag') || undefined,
})

export function handleItems(userId: string, res: ServerResponse, url: URL) {
  const p = url.searchParams
  const raw = p.get('cursor')
  const after = raw === null ? null : decodeCursor<Partial<After>>(raw)
  if (raw !== null && !isAfter(after)) return fail(res, 400, 'bad_cursor', 'bad cursor')
  const u = userId
  const view = viewOf(u, p)
  if (!view) return fail(res, 404, 'not_found', 'space not found')
  const q = p.get('q')?.trim()
  // What meaning alone found is not a match: the board lists those apart.
  const found = q
    ? new Set(
        search({ userId: u, text: q, use: 'board', meaning: null })
          .filter(h => h.how !== 'meaning')
          .map(h => h.itemId),
      )
    : null
  const inView = found ? view.rows.filter(i => found.has(i.id)) : view.rows
  const matching = query.applyFilters(inView, chips(p))
  const oldestFirst = p.get('sort') === 'oldest'
  const ordered = oldestFirst ? matching.toReversed() : matching
  const rest = isAfter(after) ? ordered.filter(i => (oldestFirst ? isOlder(after, i) : isOlder(i, after))) : ordered
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(p.get('limit') || '', 10) || DEFAULT_LIMIT))
  const page = rest.slice(0, limit)
  const last = page.at(-1)
  const all = query.choicesOf(inView, {})
  const body: ItemsPage = {
    items: cardsFor(
      u,
      page.map(i => i.id),
    ).map(toItem),
    next:
      last && rest.length > limit
        ? encodeCursor({ library: libraryId(), createdAt: last.createdAt, seq: last.seq } satisfies After)
        : null,
    ...(raw === null && {
      first: {
        total: matching.length,
        // Ignoring type and source: a chip says how many it would show.
        facets: { types: all.types, sources: all.sources },
        pending: countPending(u, view.exclude),
        since: changesCursor(u),
        ...(p.has('choices') && { choices: query.choicesOf(inView, chips(p), p.get('find') ?? '') }),
      },
    }),
  }
  json(res, 200, body)
}

// "Similar in meaning": what a search found by meaning and not by its words,
// best first. A request of its own, so the exact list never waits on an
// embedding call. Empty for a pasted link, which is neither embedded nor
// compared: the words side already finds the item saved for it.
export async function handleSimilar(userId: string, res: ServerResponse, url: URL) {
  const p = url.searchParams
  const view = viewOf(userId, p)
  if (!view) return fail(res, 404, 'not_found', 'space not found')
  const q = p.get('q')?.trim()
  const meaning = q && !isLikelyUrl(q) ? await queryMeaning(userId, q) : null
  let ids: string[] = []
  if (q && meaning) {
    const within = new Set(query.applyFilters(view.rows, chips(p)).map(i => i.id))
    ids = search({ userId, text: q, use: 'board', meaning, within })
      .filter(h => h.how === 'meaning')
      .map(h => h.itemId)
  }
  const body: SimilarPage = { items: cardsFor(userId, ids).map(toItem) }
  json(res, 200, body)
}

export const answer = (res: ServerResponse, item: Item | null) => {
  if (!item) return fail(res, 404, 'not_found', 'item not found')
  const body: { item: ItemDetail } = { item: toDetail(item) }
  json(res, 200, body)
}

// Every save returns instantly with heuristic metadata (regex type, derived
// title). The page is fetched, labelled and indexed in the background, and the
// card updates as each lands (`pending` flags it). A failure anywhere just
// leaves the heuristic version; the item itself is never lost.
//
// JSON is a link or a note; octet-stream is an image, a PDF or audio, the file itself
// as the body (the router lets nothing else change data).
export async function handleSaveItem(who: Who, req: IncomingMessage, res: ServerResponse) {
  const clientId = String(req.headers['x-kothai-client-id'] ?? '') || undefined
  if (clientId && clientId.length > 100)
    throw new BadBody('invalid_input', 'X-Kothai-Client-Id: at most 100 characters')
  const input = isFile(req) ? await fileOf(req) : await jsonOf(req)
  if (typeof input === 'string') return fail(res, 400, input, REFUSED[input])
  const { item, alreadySaved } = await saveCapture(who.userId, input, { clientId })
  // A save-only key gets no card: a leaked one must not read a note, tags or a
  // summary. It does learn that a link was already saved, so the phone can say
  // "Already saved" (ruled in piece 1's handover): that a link exists, never its card.
  const body: Saved =
    who.scope === 'save' ? { id: item.id, alreadySaved } : { id: item.id, alreadySaved, item: toDetail(item) }
  json(res, 200, body)
}

const REFUSED = {
  // Links only. The client's detect chip applies this same test, so this is
  // reached only by a client that skipped it.
  links_only: 'Kothai saves links: paste one starting with https://',
  empty: 'Write something to save.',
}

const isFile = (req: IncomingMessage) =>
  (req.headers['content-type'] || '').toLowerCase().startsWith('application/octet-stream')

async function jsonOf(req: IncomingMessage): Promise<SaveInput | keyof typeof REFUSED> {
  const body = await readBodyAs(req, bodies.saveItem)
  if ('text' in body) return body.text.trim() ? { kind: 'note', text: body.text } : 'empty'
  const url = body.url.trim()
  return isLikelyUrl(url) ? { kind: 'link', url, note: body.note ?? '' } : 'links_only'
}

async function fileOf(req: IncomingMessage): Promise<SaveInput> {
  const { path, sniffed } = await receiveFile(req)
  // The name is only ever a title: the file is stored as orig-<id>.<ext>.
  const raw = String(req.headers['x-kothai-filename'] ?? '')
  return { kind: 'file', type: sniffed.type, ext: sniffed.ext, path, name: decoded(raw).slice(0, 200) }
}

// Percent-encoded, since a header carries no UTF-8. A name that is not (a bare
// "100%.png") is taken as it came.
function decoded(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

// The client's deep-linked expanded view (/item/<id>) opens before any page of
// the board has loaded, so it asks for just that item.
// Its passages only when asked (`?passages=1`): an article's are its text
// again, about half a megabyte on a long one, and the phone polls the detail
// every 3 s. The web asks when it opens a citation (spec decision 2).
export function handleItem(userId: string, res: ServerResponse, id: string, url: URL) {
  const item = getItem(userId, id)
  if (!item || url.searchParams.get('passages') !== '1') return answer(res, item)
  const body: { item: ItemDetail } = { item: { ...toDetail(item), passages: passagesOf(userId, id) } }
  json(res, 200, body)
}

// Fetch (once) an Instagram post whose slides were never checked, when the
// expanded view opens it. Only this path is lazy: a new save's fetch, an
// import's included, downloads every slide by design (the phase 3 extraction
// spec), so what is still unchecked is mostly posts saved before that. Those are
// never fetched in bulk: a library of a few thousand would be hours of requests
// and thousands of pictures for decks nobody has looked at. 'boot', because work Kothai starts by itself on a saved item goes
// straight to the index (queueNext): opening a card must not start paid work.
// The open waits behind the 15 s Instagram gap at most once, since a waitedFor
// job goes first in its lane.
// Always answers with the current item, so a single-image post or a failed read
// just comes back deck-less rather than erroring; the view keeps showing its
// single thumbnail either way.
export async function handleItemSlides(userId: string, res: ServerResponse, id: string) {
  const u = userId
  const item = getItem(u, id)
  if (item && !item.slidesCheckedAt && item.url && isInstagramPost(item.url)) {
    queue(u, id, 'fetch', { priority: PRIORITY.waitedFor, reason: 'opened' })
    await settled(id, 'fetch')
  }
  answer(res, getItem(u, id) ?? item)
}

// What a person changes of an item by hand is searched, so the index follows it.
// Inside the caller's transaction: an edit must not be saved and left unfindable.
export function reindexed(userId: string, id: string): Item | null {
  writeWords(userId, id)
  queue(userId, id, 'index', { priority: PRIORITY.edit, reason: 'tag-edit' })
  return getItem(userId, id)
}

// The two fields a person edits: the tags, and their own note.
export async function handleUpdateItem(userId: string, req: IncomingMessage, res: ServerResponse, id: string) {
  const { tags, note } = await readBodyAs(req, bodies.updateItem)
  if (!tags && note === undefined) return fail(res, 400, 'nothing_to_update', 'nothing to update')
  const u = userId
  const item = transaction(() => {
    const before = getItem(u, id)
    if (!before) return null
    if (tags) setTags(u, id, normalizeTags(tags, { max: 40 }), { edited: true })
    // A note card's note is the card itself: clipped as capture.ts saves it.
    // A link's note grows past 4000 when the link is saved again with a note
    // (capture.ts saveAgain): an edit of one word must not cut what was there.
    const room = before.type === 'note' ? 100_000 : Math.max(4000, before.note.length)
    if (note !== undefined) patchItem(u, id, { note: note.slice(0, room) })
    return reindexed(u, id)
  })
  answer(res, item)
}

// Label one item again, discarding its current tags: the "Re-tag" button in
// the item's detail view.
export const handleRelabelItem = (userId: string, res: ServerResponse, id: string, afresh = false) =>
  answer(res, relabel(userId, id, afresh))

// "Transcribe": an episode too long to be transcribed without asking, one saved
// before a speech model was connected, or one that failed.
export function handleTranscribe(userId: string, res: ServerResponse, id: string) {
  const asked = askForTranscript(userId, id)
  if (asked === 'speech_off') return fail(res, 409, asked, 'Connect a speech model in Settings to get a transcript.')
  if (asked === 'no_audio') return fail(res, 409, asked, 'There is no audio here to transcribe.')
  answer(res, asked === 'not_found' ? null : asked)
}

export function handleDeleteItem(userId: string, res: ServerResponse, id: string) {
  const ok = trashItem(userId, id)
  return ok ? json(res, 200, { ok }) : fail(res, 404, 'not_found', 'item not found')
}

// The person opened it. A request of its own, because fetching an item is no
// sign of that: the web refetches one that is still being worked on, and
// scripts read them. `reading`: it was from before Kothai listed what a save
// names, and is being read for that now.
export const handleOpened = async (userId: string, res: ServerResponse, id: string) =>
  markOpened(userId, id)
    ? json(res, 200, { ok: true, reading: await readOnOpening(userId, id) })
    : fail(res, 404, 'not_found', 'item not found')
