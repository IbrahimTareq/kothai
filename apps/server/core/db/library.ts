// The library as a whole. Emptied at once: a wipe, or the first half of a
// restore. Users, settings and the record of AI calls are the install's, not
// the library's, and stay.
import { countItems, listItems } from './items.ts'
import { PRIORITY, queue } from './jobs.ts'
import { db, newLibraryId, nextRev, transaction } from './open.ts'

// The members' chats too: they quote what was saved.
const EVERYONES = 'user_id IN (SELECT id FROM users WHERE id = ?1 OR library = ?1)'

export function clearLibrary(userId: string): { items: number; spaces: number; chats: number; tags: number } {
  const count = (sql: string) => Number(db().prepare(sql).get(userId)?.n)
  return transaction(() => {
    const cleared = {
      items: countItems(userId),
      spaces: count('SELECT count(*) AS n FROM spaces WHERE user_id = ? AND deleted_at IS NULL'),
      chats: count(`SELECT count(*) AS n FROM chats WHERE ${EVERYONES}`),
      tags: count(
        `SELECT count(DISTINCT tag) AS n FROM item_tags t JOIN items i ON i.id = t.item_id
           WHERE t.user_id = ? AND i.deleted_at IS NULL`,
      ),
    }
    db().prepare('DELETE FROM passage_words WHERE rowid IN (SELECT id FROM passages WHERE user_id = ?)').run(userId)
    // Lifted first: a space may not be deleted while another names it as parent.
    db().prepare('UPDATE spaces SET parent_id = NULL WHERE user_id = ?').run(userId)
    // Items and chats take their tags, text, files, passages and jobs with them.
    db().prepare(`DELETE FROM chats WHERE ${EVERYONES}`).run(userId)
    for (const table of ['spaces', 'items', 'tag_vectors', 'sorts'])
      db().prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId)
    newLibraryId()
    return cleared
  })
}

const MAX_FETCH_TRIES = 5

// Everything a library that has just arrived still needs, whether moved from
// the old database or restored from a backup. Part of the same transaction as
// its arrival, so a server killed right after still knows what is left.
// Indexing is for all of it; a fetch, or a PDF's read, only for what never had
// one. No model reads any of it: that costs money, and waits for the person to
// ask.
export function queueMissing(userId: string): void {
  const opts = { priority: PRIORITY.bulk, reason: 'boot' as const }
  for (const item of listItems(userId)) {
    if (item.url && !item.fetchedAt && item.fetchTries < MAX_FETCH_TRIES) queue(userId, item.id, 'fetch', opts)
    if (item.type === 'pdf' && !item.fetchedAt && item.fetchTries < MAX_FETCH_TRIES)
      queue(userId, item.id, 'read', opts)
    if (item.imageSource && !item.thumb) queue(userId, item.id, 'image', opts)
    queue(userId, item.id, 'index', opts)
  }
}

// For "label everything again": what was labelled is owed a label once more.
export const forgetLabels = (userId: string): void =>
  void db()
    .prepare(
      'UPDATE items SET labelled_at = NULL, rev = ? WHERE user_id = ? AND labelled_at IS NOT NULL AND deleted_at IS NULL',
    )
    .run(nextRev(), userId)
