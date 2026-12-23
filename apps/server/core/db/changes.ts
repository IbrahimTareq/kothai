// The changes feed: what moved since a client last asked. Every write to an
// item takes the next number (open.ts), so "since" is one comparison.
import { db, currentRev, transaction } from './open.ts'
import { selectCards } from './items.ts'
import type { ItemCard } from './items.ts'

export const itemsChangedSince = (userId: string, rev: number): ItemCard[] => selectCards(userId, 'AND i.rev > ?', rev)

export const deletedSince = (userId: string, rev: number): string[] =>
  db()
    .prepare('SELECT id FROM items WHERE user_id = ? AND deleted_at IS NOT NULL AND rev > ?')
    .all(userId, rev)
    .map(r => String(r.id))

// False when markers newer than `rev` have been purged: deletions would be
// missing from the answer, so the client has to load everything again.
export const canAnswerFrom = (rev: number): boolean =>
  rev <= currentRev() && rev >= Number(db().prepare("SELECT value FROM meta WHERE key = 'purged'").get()?.value ?? 0)

// Not the trash, however old: its files are still on disk, and only the row
// says which they are. It is wiped first (bringback/trash.ts), and is a marker
// like any other from then on.
export function purgeDeleted(olderThanDays = 90): void {
  const before = new Date(Date.now() - olderThanDays * 86_400_000).toISOString()
  transaction(() => {
    const newest = db()
      .prepare('SELECT max(rev) AS rev FROM items WHERE deleted_at < ? AND trashed = 0')
      .get(before)?.rev
    if (newest !== null && newest !== undefined)
      db()
        .prepare(
          `INSERT INTO meta VALUES ('purged', ?) ON CONFLICT (key) DO UPDATE
             SET value = max(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))`,
        )
        .run(String(newest))
    db().prepare('DELETE FROM items WHERE deleted_at < ? AND trashed = 0').run(before)
    // A space's own children were lifted when it was removed, so nothing points at it.
    db().prepare('DELETE FROM spaces WHERE deleted_at < ?').run(before)
  })
}
