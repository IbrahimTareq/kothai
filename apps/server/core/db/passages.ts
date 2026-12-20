// Passages: the pieces of an item that search looks at, and their word index.
import { db } from './open.ts'

// The word index keeps no copy of the text, so nothing removes its rows by
// itself: they go here, with the passages they belong to, or a search would
// answer with passages that no longer exist.
export function dropPassages(itemId: string): void {
  db().prepare('DELETE FROM passage_words WHERE rowid IN (SELECT id FROM passages WHERE item_id = ?)').run(itemId)
  db().prepare('DELETE FROM passages WHERE item_id = ?').run(itemId)
}
