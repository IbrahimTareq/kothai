// The things found in a save: places, recipes, films, books and products. One a
// person removes keeps its row, so reading the save again does not bring it back.
import type { FoundDetails, FoundKind } from '@kothai/api'
import { db, transaction } from './open.ts'
import { touchItem } from './items.ts'

export type { FoundDetails, FoundKind }

export type SeenIn = 'caption' | 'pictures' | 'video'

export interface NewFound {
  kind: FoundKind
  name: string
  city: string | null
  details: FoundDetails
  seenIn: SeenIn
  frameAt: number | null // seconds into the video
  frameFile: string | null // files.id of the kept frame
}

export interface Found extends NewFound {
  id: number
  pos: number
}

export const liveFound = (itemId: string): Found[] =>
  db()
    .prepare('SELECT * FROM found WHERE item_id = ? AND removed_at IS NULL ORDER BY pos')
    .all(itemId)
    .map(r => ({
      id: Number(r.id),
      // The schema's CHECKs hold these two to their types.
      kind: r.kind as FoundKind,
      pos: Number(r.pos),
      name: String(r.name),
      city: r.city === null ? null : String(r.city),
      details: JSON.parse(String(r.details)),
      seenIn: r.seen_in as SeenIn,
      frameAt: r.frame_at === null ? null : Number(r.frame_at),
      frameFile: r.frame_file === null ? null : String(r.frame_file),
    }))

// A model does not spell a name the same way twice: "Café" comes back as "CAFE".
const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

export const sameFind = (a: Pick<Found, 'kind' | 'name'>, b: Pick<Found, 'kind' | 'name'>): boolean =>
  a.kind === b.kind && plain(a.name) === plain(b.name)

// Puts these in place of the item's live finds, less any the person removed.
export function replaceFound(userId: string, itemId: string, finds: NewFound[]): Found[] {
  return transaction(() => {
    if (!touchItem(userId, itemId)) return []
    const removed = db()
      .prepare('SELECT kind, name FROM found WHERE item_id = ? AND removed_at IS NOT NULL')
      .all(itemId)
      .map(r => ({ kind: r.kind as FoundKind, name: String(r.name) }))
    db().prepare('DELETE FROM found WHERE item_id = ? AND removed_at IS NULL').run(itemId)
    const add = db().prepare(
      `INSERT INTO found (user_id, item_id, kind, pos, name, city, details, seen_in, frame_at, frame_file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const kept = finds.filter(f => !removed.some(r => sameFind(r, f)))
    for (const [pos, f] of kept.entries())
      add.run(userId, itemId, f.kind, pos, f.name, f.city, JSON.stringify(f.details), f.seenIn, f.frameAt, f.frameFile)
    // A frame, or a film's poster, is kept only for a live find. One that only a removed find was
    // read from would otherwise stay in uploads for good, a picture of nothing
    // the person still has; its row goes, and removeUnused takes the file.
    db()
      .prepare(
        `DELETE FROM files WHERE item_id = ?1 AND role = 'frame' AND id NOT IN
           (SELECT f.id FROM files f JOIN found ON f.id IN (found.frame_file, json_extract(found.details, '$.poster'))
             WHERE found.item_id = ?1 AND removed_at IS NULL)`,
      )
      .run(itemId)
    return liveFound(itemId)
  })
}

// Takes a find off its card, or puts it back; false when the save, live, has no
// such find. The frame it was read from is kept with the row, so that Undo loses
// nothing, and goes when the save is read again (replaceFound).
export function setRemoved(userId: string, itemId: string, id: number, removed: boolean): boolean {
  return transaction(() => {
    const has = db().prepare('SELECT 1 FROM found WHERE id = ? AND item_id = ?').get(id, itemId)
    if (!has || !touchItem(userId, itemId)) return false
    // Read again since it was removed, the save may have another in its place:
    // a restore finds passages by place, and two in one doubled them.
    db()
      .prepare(
        `UPDATE found SET removed_at = ?1, pos = CASE
           WHEN ?1 IS NULL AND EXISTS (SELECT 1 FROM found o WHERE o.item_id = ?3 AND o.id <> ?2 AND o.pos = found.pos
             AND o.removed_at IS NULL) THEN (SELECT max(pos) + 1 FROM found WHERE item_id = ?3) ELSE pos END
           WHERE id = ?2`,
      )
      .run(removed ? new Date().toISOString() : null, id, itemId)
    return true
  })
}
