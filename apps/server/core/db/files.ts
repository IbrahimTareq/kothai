// The files in data/uploads an item or a chat question owns. Rows only: the
// bytes are written and removed by whoever calls this.
import { randomUUID } from 'node:crypto'
import { db, transaction } from './open.ts'
import { touchItem } from './items.ts'
import type { StoredFile } from './items.ts'

const insert = (
  userId: string,
  itemId: string,
  role: 'thumb' | 'slide' | 'original',
  pos: number,
  name: string,
  ratio: number | null = null,
) =>
  db()
    .prepare('INSERT INTO files (id, user_id, item_id, role, pos, name, ratio) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), userId, itemId, role, pos, name, ratio)

// The row is kept when the picture is replaced: an old chat refers to it by id.
export function setThumb(
  userId: string,
  itemId: string,
  { name, ratio }: { name: string; ratio: number | null },
): void {
  transaction(() => {
    if (!touchItem(userId, itemId)) return
    const kept = db()
      .prepare("UPDATE files SET name = ?, ratio = ? WHERE item_id = ? AND role = 'thumb'")
      .run(name, ratio, itemId).changes
    if (!kept) insert(userId, itemId, 'thumb', 0, name, ratio)
  })
}

// Written once, with the item, by the save that moved the file into uploads.
export const setOriginal = (userId: string, itemId: string, name: string): void => {
  insert(userId, itemId, 'original', 0, name)
}

export function setSlides(userId: string, itemId: string, names: string[]): void {
  transaction(() => {
    if (!touchItem(userId, itemId)) return
    db().prepare("DELETE FROM files WHERE item_id = ? AND role = 'slide'").run(itemId)
    for (const [pos, name] of names.entries()) insert(userId, itemId, 'slide', pos, name)
  })
}

export function fileFor(userId: string, id: string): (StoredFile & { role: string }) | null {
  const r = db().prepare('SELECT id, name, ratio, role FROM files WHERE id = ? AND user_id = ?').get(id, userId)
  return r
    ? { id: String(r.id), name: String(r.name), ratio: r.ratio === null ? null : Number(r.ratio), role: String(r.role) }
    : null
}

export const fileNames = (userId: string, itemId: string): string[] =>
  db()
    .prepare('SELECT name FROM files WHERE user_id = ? AND item_id = ?')
    .all(userId, itemId)
    .map(r => String(r.name))

// Whether anything still refers to a file, asked before removing one.
export const isFileUsed = (name: string): boolean =>
  db().prepare('SELECT 1 FROM files WHERE name = ? LIMIT 1').get(name) !== undefined
