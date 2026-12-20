import { normalizeTags } from '../data/tags.ts'
import { getItem } from '../core/db/items.ts'
import { ownerId } from '../core/db/open.ts'
import * as spaces from '../core/db/spaces.ts'
import { toCollection } from '../note-shape.ts'
import { json, readBody } from '../lib/http.ts'
import { sanitizeCanvas } from '../lib/canvas.ts'
import type { CollectionPatch } from '../types.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

// readBody hands back `unknown` — these bodies are whatever the client posted.
// Local rather than lifted into apps/server/lib/: that directory is the security
// floor, and a guard there needs a test that fails without it (CLAUDE.md).
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// ---- collections (Spaces) ----------------------------------------------
export function handleCollections(res: ServerResponse) {
  json(res, 200, { collections: spaces.all(ownerId()).map(toCollection) })
}

// Whether `parentId` may hold space `id` (null: a space not made yet). Answers
// the error to send, or null when it may. The walk up always ends at the top
// level: every stored parentId passed through here, or through a move or
// restore, which refuses spaces that loop (checkNesting in core/db/old-format.ts).
function parentError(id: string | null, parentId: unknown) {
  const bad = { code: 400, error: 'invalid parent' }
  if (typeof parentId !== 'string' || !parentId) return bad
  const u = ownerId()
  if (!spaces.get(u, parentId)) return bad
  for (let at: string | undefined = parentId; at; at = spaces.get(u, at)?.parentId) {
    if (at === id) return bad
  }
  return null
}

export async function handleCreateCollection(req: IncomingMessage, res: ServerResponse) {
  const body = await readBody(req)
  const fields = isRecord(body) ? body : {}
  const name = String(fields.name || '').trim()
  if (!name) return json(res, 400, { error: 'name required' })
  const { parentId } = fields
  if (parentId !== undefined) {
    const bad = parentError(null, parentId)
    if (bad) return json(res, bad.code, { error: bad.error })
  }
  const c = spaces.create(ownerId(), {
    name: name.slice(0, 120),
    tags: normalizeTags(fields.tags, { max: 40 }),
    parentId: typeof parentId === 'string' ? parentId : undefined,
  })
  json(res, 200, { collection: toCollection(c) })
}

export async function handleUpdateCollection(req: IncomingMessage, res: ServerResponse, id: string) {
  const body = await readBody(req)
  const fields = isRecord(body) ? body : {}
  const patch: CollectionPatch = {}
  if (typeof fields.name === 'string') {
    const name = fields.name.trim()
    if (!name) return json(res, 400, { error: 'name cannot be empty' })
    patch.name = name.slice(0, 120)
  }
  if (typeof fields.description === 'string') patch.description = fields.description.trim().slice(0, 500)
  if (Array.isArray(fields.tags)) patch.tags = normalizeTags(fields.tags, { max: 40 })
  if (fields.parentId === null) patch.parentId = null
  else if (fields.parentId !== undefined) {
    const bad = parentError(id, fields.parentId)
    if (bad) return json(res, bad.code, { error: bad.error })
    patch.parentId = String(fields.parentId)
  }
  if (fields.canvas === null) patch.canvas = null
  else if (fields.canvas !== undefined) {
    const doc = sanitizeCanvas(fields.canvas)
    if (!doc) return json(res, 400, { error: 'invalid canvas' })
    patch.canvas = doc
  }
  if (!Object.keys(patch).length) return json(res, 400, { error: 'nothing to update' })
  const c = spaces.update(ownerId(), id, patch)
  if (!c) return json(res, 404, { error: 'collection not found' })
  json(res, 200, { collection: toCollection(c) })
}

export async function handleAddItem(req: IncomingMessage, res: ServerResponse, id: string) {
  const body = await readBody(req)
  const fields = isRecord(body) ? body : {}
  const itemId = String(fields.itemId || '')
  if (!itemId) return json(res, 400, { error: 'itemId required' })
  if (!getItem(ownerId(), itemId)) return json(res, 404, { error: 'item not found' })
  const c = spaces.addItem(ownerId(), id, itemId)
  if (!c) return json(res, 404, { error: 'collection not found' })
  json(res, 200, { collection: toCollection(c) })
}

export function handleRemoveItem(res: ServerResponse, id: string, itemId: string) {
  const c = spaces.removeItem(ownerId(), id, itemId)
  if (!c) return json(res, 404, { error: 'collection not found' })
  json(res, 200, { collection: toCollection(c) })
}

export function handleDeleteCollection(res: ServerResponse, id: string) {
  const ok = spaces.remove(ownerId(), id)
  return json(res, ok ? 200 : 404, { ok })
}
