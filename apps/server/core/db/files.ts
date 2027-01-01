// The files in data/uploads an item or a chat question owns. Rows only: the
// bytes are written and removed by whoever calls this.
import { randomUUID } from 'node:crypto'
import { db, transaction } from './open.ts'
import { touchItem } from './items.ts'
import type { StoredFile } from './items.ts'

const insert = (
  userId: string,
  itemId: string,
  role: 'thumb' | 'slide' | 'original' | 'inline' | 'frame',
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

// For thumbnails saved before their shape was recorded: `measure` reads one's,
// and null leaves it for another day. No item is touched: nothing about the save
// changed, and 1,762 of them would each have come down the changes feed.
export async function fillShapes(measure: (name: string) => Promise<number | null>): Promise<void> {
  const none = db().prepare("SELECT DISTINCT name FROM files WHERE role = 'thumb' AND ratio IS NULL").all()
  for (const { name } of none) {
    const ratio = await measure(String(name))
    if (ratio !== null)
      db().prepare("UPDATE files SET ratio = ? WHERE role = 'thumb' AND name = ? AND ratio IS NULL").run(ratio, name)
  }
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

// An article's pictures, replaced with the article, or the video frames an item's
// finds were read from, replaced with its finds. Their ids, in the order given,
// are what its Markdown links to and what the finds point at.
export function setPictures(userId: string, itemId: string, role: 'inline' | 'frame', names: string[]): string[] {
  return transaction(() => {
    if (!touchItem(userId, itemId)) return []
    db().prepare('DELETE FROM files WHERE item_id = ? AND role = ?').run(itemId, role)
    return names.map((name, pos) => insert(userId, itemId, role, pos, name))
  })
}

// What this person may open: everything in the library they are in, and the
// pictures in their own chats, which nobody else in it sees.
// `title` is its item's, for a PDF's download name; a chat's picture has none.
export function fileFor(accountId: string, id: string): (StoredFile & { role: string; title: string | null }) | null {
  const r = db()
    .prepare(
      `SELECT f.id, f.name, f.ratio, f.role, i.title FROM files f LEFT JOIN items i ON i.id = f.item_id
       WHERE f.id = ?1 AND f.user_id = iif(f.message_id IS NULL,
         (SELECT coalesce(library, id) FROM users WHERE id = ?2), ?2)`,
    )
    .get(id, accountId)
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

// Two cards for one link becoming one (core/merge-duplicates.ts): `to` takes
// `from`'s files of a role in place of its own. The rows move rather than being
// copied, so their ids, which an article's Markdown links to, still resolve.
// Answers the names of `to`'s rows it dropped, for removeUnused.
export function moveFiles(userId: string, from: string, to: string, role: 'thumb' | 'slide' | 'inline'): string[] {
  return transaction(() => {
    const dropped = db()
      .prepare('DELETE FROM files WHERE user_id = ? AND item_id = ? AND role = ? RETURNING name')
      .all(userId, to, role)
      .map(r => String(r.name))
    db()
      .prepare('UPDATE files SET item_id = ? WHERE user_id = ? AND item_id = ? AND role = ?')
      .run(to, userId, from, role)
    touchItem(userId, to)
    return dropped
  })
}
