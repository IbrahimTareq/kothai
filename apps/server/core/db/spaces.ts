// Spaces: named groups of items. A space may carry a tag rule, and an item
// whose tags match any of them is added by itself, unless it was once removed
// by hand. Spaces nest, and each may have a freeform canvas.
import type { CanvasDoc, Space as WireSpace } from '@kothai/api'
import { randomUUID } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import { normalizeTag, twinKey } from '../../data/tags.ts'
import { db, nextRev, transaction } from './open.ts'
import { selectCards } from './items.ts'
import type { ItemCard } from './items.ts'

// `covers` are still rows of this library here, not what is sent.
export type Space = Omit<WireSpace, 'covers'>
// null lifts a space to the top level, or clears its canvas.
export type SpacePatch = Partial<Pick<Space, 'name' | 'description' | 'tags' | 'auto'>> & {
  parentId?: string | null
  canvas?: CanvasDoc | null
}
export type SpaceWithCovers = Space & { covers: ItemCard[] }

// Tile previews for the Spaces list: the newest few members.
const COVER_COUNT = 3

// Live ones only: an item in the trash keeps its place, to have it back.
const members = (spaceId: string, state: 'in' | 'removed'): string[] =>
  db()
    .prepare(
      `SELECT item_id FROM space_items s JOIN items i ON i.id = s.item_id
         WHERE space_id = ? AND state = ? AND i.deleted_at IS NULL ORDER BY pos DESC`,
    )
    .all(spaceId, state)
    .map(r => String(r.item_id))

// parentId, description and canvas are left out when there is none: their
// absence is what a reader tests for.
function toSpace(r: Record<string, SQLOutputValue>): Space {
  const id = String(r.id)
  const itemIds = members(id, 'in')
  return {
    id,
    createdAt: String(r.created_at),
    name: String(r.name),
    tags: JSON.parse(String(r.rule_tags)),
    itemIds,
    removedIds: members(id, 'removed'),
    count: itemIds.length,
    auto: r.auto === 1,
    ...(r.parent_id ? { parentId: String(r.parent_id) } : {}),
    ...(r.description ? { description: String(r.description) } : {}),
    ...(r.canvas ? { canvas: JSON.parse(String(r.canvas)) } : {}),
  }
}

const rows = (userId: string): Space[] =>
  db()
    .prepare('SELECT * FROM spaces WHERE user_id = ? AND deleted_at IS NULL ORDER BY seq DESC')
    .all(userId)
    .map(toSpace)

function withCovers(userId: string, s: Space): SpaceWithCovers {
  const ids = s.itemIds.slice(0, COVER_COUNT)
  const cards = new Map(
    selectCards(userId, 'AND i.id IN (?, ?, ?)', ids[0] ?? null, ids[1] ?? null, ids[2] ?? null).map(c => [c.id, c]),
  )
  return { ...s, covers: ids.map(id => cards.get(id)).filter(c => c !== undefined) }
}

export const all = (userId: string): SpaceWithCovers[] => rows(userId).map(s => withCovers(userId, s))

export function get(userId: string, id: string): Space | null {
  const row = db().prepare('SELECT * FROM spaces WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId)
  return row ? toSpace(row) : null
}

// Moves on every change to any space, membership included, so the feed knows
// when to say that they have changed.
export const spacesRev = (userId: string): number =>
  Number(db().prepare('SELECT max(rev) AS rev FROM spaces WHERE user_id = ?').get(userId)?.rev ?? 0)

const touch = (id: string) => db().prepare('UPDATE spaces SET rev = ? WHERE id = ?').run(nextRev(), id)

// Every change goes through here: one transaction, the space read before and
// after, and null for a space that is not this user's.
function change(userId: string, id: string, fn: (s: Space) => void): SpaceWithCovers | null {
  return transaction(() => {
    const s = get(userId, id)
    if (!s) return null
    fn(s)
    const after = get(userId, id)
    return after && withCovers(userId, after)
  })
}

const norm = (tags: string[]): string[] => tags.map(normalizeTag).filter(Boolean)

// Puts items in, in order, each in front of the last. Already there: it keeps
// its place. Once removed by hand: adding it again by hand clears that. Only
// this user's items, so an id from somewhere else is ignored.
function attach(userId: string, spaceId: string, itemIds: string[]): void {
  const add = db().prepare(
    `INSERT INTO space_items (space_id, item_id, state, pos)
     SELECT ?, id, 'in', (SELECT coalesce(max(pos), 0) + 1 FROM space_items WHERE space_id = ?)
       FROM items WHERE id = ? AND user_id = ? AND deleted_at IS NULL
     ON CONFLICT (space_id, item_id) DO UPDATE SET state = 'in', pos = excluded.pos WHERE state = 'removed'`,
  )
  let added = 0
  for (const itemId of itemIds) added += Number(add.run(spaceId, spaceId, itemId, userId).changes)
  if (added) touch(spaceId)
}

// Adds every item whose tags match the rule, however they are spelled: an import
// keeps tags as the person wrote them ("machine learning").
function backfill(userId: string, s: Space): void {
  const rule = new Set(s.tags.map(twinKey))
  const tags = db()
    .prepare('SELECT DISTINCT tag FROM item_tags WHERE user_id = ?')
    .all(userId)
    .map(r => String(r.tag))
    .filter(t => rule.has(twinKey(t)))
  const matching = db()
    .prepare(
      `SELECT id FROM items WHERE user_id = ? AND deleted_at IS NULL
         AND id IN (SELECT item_id FROM item_tags WHERE tag IN (SELECT value FROM json_each(?))) ORDER BY seq DESC`,
    )
    .all(userId, JSON.stringify(tags))
    .map(r => String(r.id))
  const removed = new Set(s.removedIds)
  attach(
    userId,
    s.id,
    matching.filter(id => !removed.has(id)),
  )
}

export function create(
  userId: string,
  {
    name,
    tags = [],
    parentId,
    description,
    auto = false,
  }: { name: string; tags?: string[]; parentId?: string; description?: string; auto?: boolean },
): SpaceWithCovers {
  const id = randomUUID()
  return transaction(() => {
    db()
      .prepare(
        `INSERT INTO spaces (id, user_id, parent_id, name, description, auto, rule_tags, created_at, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        parentId ?? null,
        name,
        description || null,
        Number(auto),
        JSON.stringify(norm(tags)),
        new Date().toISOString(),
        nextRev(),
      )
    const made = change(userId, id, s => {
      if (s.tags.length) backfill(userId, s)
    })
    if (!made) throw new Error('the new space is gone')
    return made
  })
}

const inTrash = (spaceId: string): string[] =>
  db()
    .prepare('SELECT item_id FROM space_items s JOIN items i ON i.id = s.item_id WHERE space_id = ? AND i.trashed = 1')
    .all(spaceId)
    .map(r => String(r.item_id))

// Editing the rule adds what now matches and never takes out what no longer
// does. The route has already refused a parent that is missing or would loop,
// and sanitised the canvas.
export function update(userId: string, id: string, patch: SpacePatch): SpaceWithCovers | null {
  return change(userId, id, s => {
    const set = (column: string, value: string | number | null) =>
      db().prepare(`UPDATE spaces SET ${column} = ? WHERE id = ?`).run(value, id)
    if (patch.name !== undefined) set('name', patch.name)
    if (patch.description !== undefined) set('description', patch.description || null)
    if (patch.parentId !== undefined) set('parent_id', patch.parentId)
    if (patch.auto !== undefined) set('auto', Number(patch.auto))
    // A device sends its whole canvas, and one that had not heard of a delete
    // drew the card again, to come back with the item when it was restored.
    if (patch.canvas !== undefined) set('canvas', patch.canvas && JSON.stringify(without(patch.canvas, inTrash(id))))
    if (patch.tags) {
      const tags = norm(patch.tags)
      set('rule_tags', JSON.stringify(tags))
      if (tags.length) backfill(userId, { ...s, tags })
    }
    touch(id)
  })
}

// Its sub-spaces move up to its own parent rather than going with it: deleting
// a space never deletes what was filed in it, other spaces included.
//
// `unused`: only one that holds nothing, not even something in the trash that
// would come back to it.
export function remove(userId: string, id: string, { unused = false } = {}): boolean {
  return transaction(() => {
    const gone = get(userId, id)
    if (!gone) return false
    const holds = gone.count || gone.canvas || gone.tags.length || inTrash(id).length
    if (unused && (holds || rows(userId).some(s => s.parentId === id))) return false
    db()
      .prepare('UPDATE spaces SET parent_id = ?, rev = ? WHERE parent_id = ?')
      .run(gone.parentId ?? null, nextRev(), id)
    db().prepare('DELETE FROM space_items WHERE space_id = ?').run(id)
    db()
      .prepare(
        `UPDATE spaces SET deleted_at = ?, rev = ?, name = '', description = NULL, canvas = NULL, rule_tags = '[]',
           parent_id = NULL WHERE id = ?`,
      )
      .run(new Date().toISOString(), nextRev(), id)
    return true
  })
}

export const addItems = (userId: string, id: string, itemIds: string[]): SpaceWithCovers | null =>
  change(userId, id, () => attach(userId, id, itemIds))

// Undoes addItems: these leave as if never added, so a rule may still collect
// them, but for those that had been taken out by hand before, or have been since.
export const takeBack = (userId: string, id: string, added: string[], wereOut: string[]): SpaceWithCovers | null =>
  change(userId, id, s => {
    for (const itemId of added) {
      const entry = "WHERE space_id = ? AND item_id = ? AND state = 'in'"
      if (wereOut.includes(itemId)) db().prepare(`UPDATE space_items SET state = 'removed' ${entry}`).run(id, itemId)
      else db().prepare(`DELETE FROM space_items ${entry}`).run(id, itemId)
      // Read again: each card taken off is written back.
      pruneCanvas(get(userId, id) ?? s, itemId)
    }
    touch(id)
  })

// The canvas without these items' cards and any line that touched one.
function without(canvas: CanvasDoc, itemIds: string[]): CanvasDoc {
  const gone = new Set(canvas.nodes.filter(n => n.type === 'item' && itemIds.includes(n.itemId)).map(n => n.id))
  if (!gone.size) return canvas
  return {
    nodes: canvas.nodes.filter(n => !gone.has(n.id)),
    edges: canvas.edges.filter(e => !gone.has(e.fromNode) && !gone.has(e.toNode)),
  }
}

// A canvas never carries a card for an item that is not in the space.
function pruneCanvas(s: Space, itemId: string): void {
  if (!s.canvas) return
  const canvas = without(s.canvas, [itemId])
  if (canvas === s.canvas) return
  db().prepare('UPDATE spaces SET canvas = ? WHERE id = ?').run(JSON.stringify(canvas), s.id)
  touch(s.id)
}

// Taken out by hand, which sticks: the rule will not add it again. Not an item
// in the trash: a device still showing it would undo the place kept for it.
export function removeItem(userId: string, id: string, itemId: string): SpaceWithCovers | null {
  return change(userId, id, s => {
    db()
      .prepare(
        `INSERT INTO space_items (space_id, item_id, state, pos) SELECT ?, id, 'removed', 0 FROM items
           WHERE id = ? AND user_id = ? AND deleted_at IS NULL
         ON CONFLICT (space_id, item_id) DO UPDATE SET state = 'removed'`,
      )
      .run(id, itemId, userId)
    pruneCanvas(s, itemId)
    touch(id)
  })
}

// Called when an item is imported or labelled.
export function autoAdd(userId: string, itemId: string, tags: string[]): void {
  const have = new Set(norm(tags).map(twinKey))
  if (!have.size) return
  transaction(() => {
    for (const s of rows(userId))
      if (s.tags.some(t => have.has(twinKey(t))) && !s.removedIds.includes(itemId)) attach(userId, s.id, [itemId])
  })
}

// A deleted item leaves every space it was in, was removed from, or was drawn
// on the canvas of. `keepPlace` is for one moved to the trash: its entries stay,
// left out by members(), to be there when it is restored. Its card on a canvas
// goes either way.
export function forgetItem(userId: string, itemId: string, { keepPlace = false } = {}): void {
  transaction(() => {
    for (const s of rows(userId)) {
      const entry = 'FROM space_items WHERE space_id = ? AND item_id = ?'
      const held = keepPlace
        ? db().prepare(`SELECT 1 ${entry}`).get(s.id, itemId)
        : db().prepare(`DELETE ${entry}`).run(s.id, itemId).changes
      if (held) touch(s.id)
      pruneCanvas(s, itemId)
    }
  })
}

// One card folded into another that has the same link (core/merge-duplicates.ts):
// `to` takes `from`'s place in each space it has none of its own in, and
// keeps its own where it has one, a removal by hand included. On a canvas,
// `from`'s card becomes `to`'s unless `to` is drawn there already or is not in
// the space. Whatever `from` is left with goes with forgetItem.
export function moveMembership(userId: string, from: string, to: string): void {
  transaction(() => {
    const move = db().prepare(
      `UPDATE space_items SET item_id = ? WHERE space_id = ? AND item_id = ?
         AND NOT EXISTS (SELECT 1 FROM space_items WHERE space_id = ? AND item_id = ?)`,
    )
    for (const s of rows(userId)) {
      if (move.run(to, s.id, from, s.id, to).changes) touch(s.id)
      const nodes = s.canvas?.nodes ?? []
      const drawn = nodes.some(n => n.type === 'item' && n.itemId === from)
      const free = !nodes.some(n => n.type === 'item' && n.itemId === to)
      if (!s.canvas || !drawn || !free || !get(userId, s.id)?.itemIds.includes(to)) continue
      const canvas = {
        ...s.canvas,
        nodes: nodes.map(n => (n.type === 'item' && n.itemId === from ? { ...n, itemId: to } : n)),
      }
      db().prepare('UPDATE spaces SET canvas = ? WHERE id = ?').run(JSON.stringify(canvas), s.id)
      touch(s.id)
    }
  })
}
