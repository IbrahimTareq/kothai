import { bodies } from '@kothai/api/requests'
import { normalizeTags } from '../data/tags.ts'
import { getItem } from '../core/db/items.ts'
import { ownerId } from '../core/db/open.ts'
import * as spaces from '../core/db/spaces.ts'
import { toCollection } from '../note-shape.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { sanitizeCanvas } from '../lib/canvas.ts'
import type { CollectionPatch } from '../types.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

const invalid = (res: ServerResponse, error: string) => fail(res, 400, 'invalid_input', error)

// ---- collections (Spaces) ----------------------------------------------
export function handleCollections(res: ServerResponse) {
  json(res, 200, { collections: spaces.all(ownerId()).map(toCollection) })
}

// Whether `parentId` may hold space `id` (null: a space not made yet). The walk
// up always ends at the top level: every stored parentId passed through here, or
// through a move or restore, which refuses spaces that loop (checkNesting in core/db/old-format.ts).
function canHold(parentId: string, id: string | null): boolean {
  const u = ownerId()
  if (!spaces.get(u, parentId)) return false
  for (let at: string | undefined = parentId; at; at = spaces.get(u, at)?.parentId) {
    if (at === id) return false
  }
  return true
}

export async function handleCreateCollection(req: IncomingMessage, res: ServerResponse) {
  const fields = await readBodyAs(req, bodies.createSpace)
  const name = fields.name.trim()
  if (!name) return invalid(res, 'name required')
  const { parentId } = fields
  if (parentId !== undefined && !canHold(parentId, null)) return invalid(res, 'invalid parent')
  const c = spaces.create(ownerId(), {
    name: name.slice(0, 120),
    tags: normalizeTags(fields.tags, { max: 40 }),
    parentId,
  })
  json(res, 200, { collection: toCollection(c) })
}

export async function handleUpdateCollection(req: IncomingMessage, res: ServerResponse, id: string) {
  const fields = await readBodyAs(req, bodies.updateSpace)
  const patch: CollectionPatch = {}
  if (fields.name !== undefined) {
    const name = fields.name.trim()
    if (!name) return invalid(res, 'name cannot be empty')
    patch.name = name.slice(0, 120)
  }
  if (fields.description !== undefined) patch.description = fields.description.trim().slice(0, 500)
  if (fields.tags) patch.tags = normalizeTags(fields.tags, { max: 40 })
  if (fields.parentId === null) patch.parentId = null
  else if (fields.parentId !== undefined) {
    if (!canHold(fields.parentId, id)) return invalid(res, 'invalid parent')
    patch.parentId = fields.parentId
  }
  if (fields.canvas === null) patch.canvas = null
  else if (fields.canvas !== undefined) {
    const doc = sanitizeCanvas(fields.canvas)
    if (!doc) return invalid(res, 'invalid canvas')
    patch.canvas = doc
  }
  if (!Object.keys(patch).length) return fail(res, 400, 'nothing_to_update', 'nothing to update')
  const c = spaces.update(ownerId(), id, patch)
  if (!c) return fail(res, 404, 'not_found', 'collection not found')
  json(res, 200, { collection: toCollection(c) })
}

export async function handleAddItem(req: IncomingMessage, res: ServerResponse, id: string) {
  const { itemId } = await readBodyAs(req, bodies.addToSpace)
  if (!getItem(ownerId(), itemId)) return fail(res, 404, 'not_found', 'item not found')
  const c = spaces.addItem(ownerId(), id, itemId)
  if (!c) return fail(res, 404, 'not_found', 'collection not found')
  json(res, 200, { collection: toCollection(c) })
}

export function handleRemoveItem(res: ServerResponse, id: string, itemId: string) {
  const c = spaces.removeItem(ownerId(), id, itemId)
  if (!c) return fail(res, 404, 'not_found', 'collection not found')
  json(res, 200, { collection: toCollection(c) })
}

export function handleDeleteCollection(res: ServerResponse, id: string) {
  const ok = spaces.remove(ownerId(), id)
  return ok ? json(res, 200, { ok }) : fail(res, 404, 'not_found', 'collection not found')
}
