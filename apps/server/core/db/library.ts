// The library as a whole, emptied at once: a wipe, or the first half of a
// restore. Users, settings and the record of AI calls are the install's, not
// the library's, and stay.
import { countItems } from './items.ts'
import { db, newLibraryId, transaction } from './open.ts'

export function clearLibrary(userId: string): { items: number; spaces: number; chats: number; tags: number } {
  const count = (sql: string) => Number(db().prepare(sql).get(userId)?.n)
  return transaction(() => {
    const cleared = {
      items: countItems(userId),
      spaces: count('SELECT count(*) AS n FROM spaces WHERE user_id = ? AND deleted_at IS NULL'),
      chats: count('SELECT count(*) AS n FROM chats WHERE user_id = ?'),
      tags: count('SELECT count(DISTINCT tag) AS n FROM item_tags WHERE user_id = ?'),
    }
    db().prepare('DELETE FROM passage_words WHERE rowid IN (SELECT id FROM passages WHERE user_id = ?)').run(userId)
    // Lifted first: a space may not be deleted while another names it as parent.
    db().prepare('UPDATE spaces SET parent_id = NULL WHERE user_id = ?').run(userId)
    // Items and chats take their tags, text, files, passages and jobs with them.
    for (const table of ['spaces', 'chats', 'items', 'tag_vectors'])
      db().prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId)
    newLibraryId()
    return cleared
  })
}
