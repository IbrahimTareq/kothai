import type { SortCard, Space, SpaceSort } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import * as ai from '../ai/index.ts'
import { normalizeTags } from '../data/tags.ts'
import { getItem, type ItemCard } from '../core/db/items.ts'
import * as spaces from '../core/db/spaces.ts'
import { lastSort, startSort, undoSort } from '../core/sort-library.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { sanitizeCanvas } from '../lib/canvas.ts'
import { toItem, toSpace } from './wire.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

const invalid = (res: ServerResponse, error: string) => fail(res, 400, 'invalid_input', error)

export function handleSpaces(userId: string, res: ServerResponse) {
  json(res, 200, { spaces: spaces.all(userId).map(toSpace) } satisfies { spaces: Space[] })
}

// Whether `parentId` may hold space `id` (null: a space not made yet). The walk
// up always ends at the top level: every stored parentId passed through here, or
// through a move or restore, which refuses spaces that loop (checkNesting in core/db/old-format.ts).
function canHold(userId: string, parentId: string, id: string | null): boolean {
  const u = userId
  if (!spaces.get(u, parentId)) return false
  for (let at: string | undefined = parentId; at; at = spaces.get(u, at)?.parentId) {
    if (at === id) return false
  }
  return true
}

export async function handleCreateSpace(userId: string, req: IncomingMessage, res: ServerResponse) {
  const fields = await readBodyAs(req, bodies.createSpace)
  const name = fields.name.trim()
  if (!name) return invalid(res, 'name required')
  const { parentId } = fields
  if (parentId !== undefined && !canHold(userId, parentId, null)) return invalid(res, 'invalid parent')
  const c = spaces.create(userId, {
    name: name.slice(0, 120),
    tags: normalizeTags(fields.tags, { max: 40 }),
    parentId,
  })
  json(res, 200, { space: toSpace(c) })
}

export async function handleUpdateSpace(userId: string, req: IncomingMessage, res: ServerResponse, id: string) {
  const fields = await readBodyAs(req, bodies.updateSpace)
  const patch: spaces.SpacePatch = {}
  if (fields.name !== undefined) {
    const name = fields.name.trim()
    if (!name) return invalid(res, 'name cannot be empty')
    patch.name = name.slice(0, 120)
  }
  if (fields.description !== undefined) patch.description = fields.description.trim().slice(0, 500)
  if (fields.tags) patch.tags = normalizeTags(fields.tags, { max: 40 })
  if (fields.auto !== undefined) patch.auto = fields.auto
  if (fields.parentId === null) patch.parentId = null
  else if (fields.parentId !== undefined) {
    if (!canHold(userId, fields.parentId, id)) return invalid(res, 'invalid parent')
    patch.parentId = fields.parentId
  }
  if (fields.canvas === null) patch.canvas = null
  else if (fields.canvas !== undefined) {
    const doc = sanitizeCanvas(fields.canvas)
    if (!doc) return invalid(res, 'invalid canvas')
    patch.canvas = doc
  }
  if (!Object.keys(patch).length) return fail(res, 400, 'nothing_to_update', 'nothing to update')
  const c = spaces.update(userId, id, patch)
  if (!c) return fail(res, 404, 'not_found', 'space not found')
  json(res, 200, { space: toSpace(c) })
}

export function handleAddToSpace(userId: string, res: ServerResponse, id: string, itemId: string) {
  if (!getItem(userId, itemId)) return fail(res, 404, 'not_found', 'item not found')
  const c = spaces.addItems(userId, id, [itemId])
  if (!c) return fail(res, 404, 'not_found', 'space not found')
  json(res, 200, { space: toSpace(c) })
}

export function handleRemoveFromSpace(userId: string, res: ServerResponse, id: string, itemId: string) {
  const c = spaces.removeItem(userId, id, itemId)
  if (!c) return fail(res, 404, 'not_found', 'space not found')
  json(res, 200, { space: toSpace(c) })
}

export function handleDeleteSpace(userId: string, res: ServerResponse, id: string) {
  const ok = spaces.remove(userId, id)
  return ok ? json(res, 200, { ok }) : fail(res, 404, 'not_found', 'space not found')
}

// A saved picture with no small copy of it is its own.
function toSortCard(item: ItemCard): SortCard {
  const { id, title, type, thumb, file } = toItem(item)
  return { id, title, thumb: thumb ?? (type === 'image' ? file : null) }
}

function sendSort(userId: string, res: ServerResponse, status = 200) {
  const last = lastSort(userId)
  if (!last) return json(res, status, { sort: null })
  const { now, ...sort } = last
  const cards = now && {
    pile: now.pile.map(toSortCard),
    spaces: now.spaces.map(s => ({ ...s, cards: s.cards.map(toSortCard) })),
  }
  json(res, status, { sort: { ...sort, ...(cards ? { now: cards } : {}) } } satisfies { sort: SpaceSort })
}

export const handleSpaceSort = (userId: string, res: ServerResponse) => sendSort(userId, res)

export function handleSortSpaces(userId: string, res: ServerResponse) {
  if (!ai.roleEnabled('llm'))
    return fail(res, 409, 'llm_off', 'Sorting needs the language model. Connect one in Settings.')
  const started = startSort(userId)
  if (started === 'busy') return fail(res, 409, 'sorting', 'Your saves are being sorted already.')
  if (started === 'too_few')
    return fail(res, 409, 'too_few', 'There is too little here to sort yet. Save 50 things first.')
  if (started === 'reading')
    return fail(res, 409, 'still_reading', 'Your saves are still being read. Try again in a while.')
  sendSort(userId, res, 202)
}

export function handleUndoSort(userId: string, res: ServerResponse) {
  return undoSort(userId) ? sendSort(userId, res) : fail(res, 404, 'not_found', 'nothing to undo')
}
