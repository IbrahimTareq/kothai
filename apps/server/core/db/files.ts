// The files in data/uploads an item or a chat question owns. Rows only: the
// bytes are written and removed by whoever calls this.
import { randomUUID } from 'node:crypto'
import { db, transaction } from './open.ts'
import { touchItem } from './items.ts'
import type { StoredFile } from './items.ts'

const insert = (
  userId: string,
  itemId: string,
  role: 'thumb' | 'slide' | 'original' | 'inline',
  pos: number,
  name: string,
  ratio: number | null = null,
) => {
  const id = randomUUID()
  db()
    .prepare('INSERT INTO files (id, user_id, item_id, role, pos, name, ratio) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, itemId, role, pos, name, ratio)
  return id
}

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

// An article's pictures, replaced with the article. Their ids are what its
// Markdown links to, in the order given.
export function setInline(userId: string, itemId: string, names: string[]): string[] {
  return transaction(() => {
    if (!touchItem(userId, itemId)) return []
    db().prepare("DELETE FROM files WHERE item_id = ? AND role = 'inline'").run(itemId)
    return names.map((name, pos) => insert(userId, itemId, 'inline', pos, name))
  })
}

// `title` is its item's, for a PDF's download name; a chat's picture has none.
export function fileFor(userId: string, id: string): (StoredFile & { role: string; title: string | null }) | null {
  const r = db()
    .prepare(
      `SELECT f.id, f.name, f.ratio, f.role, i.title FROM files f LEFT JOIN items i ON i.id = f.item_id
       WHERE f.id = ? AND f.user_id = ?`,
    )
    .get(id, userId)
  if (!r) return null
  const ratio = r.ratio === null ? null : Number(r.ratio)
  const title = r.title === null ? null : String(r.title)
  return { id: String(r.id), name: String(r.name), ratio, role: String(r.role), title }
}

export const fileNames = (userId: string, itemId: string): string[] =>
  db()
    .prepare('SELECT name FROM files WHERE user_id = ? AND item_id = ?')
    .all(userId, itemId)
    .map(r => String(r.name))

// Whether anything still refers to a file, asked before removing one.
export const isFileUsed = (name: string): boolean =>
  db().prepare('SELECT 1 FROM files WHERE name = ? LIMIT 1').get(name) !== undefined
