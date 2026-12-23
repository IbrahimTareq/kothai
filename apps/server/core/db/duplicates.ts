// The queries behind merging the cards that share a link
// (core/merge-duplicates.ts). Over every user's library at once: the merge
// runs at start and after a restore, when no one has asked for anything.
import { canonicalUrl } from '../../links/canonical.ts'
import { db } from './open.ts'

// A link keyed by an older rule of canonicalUrl is keyed again first, or its
// duplicates would never be found. One in the trash too: under its old key,
// saving the link again would miss it and make a second card.
export function rekeyLinks(): void {
  const set = db().prepare('UPDATE items SET canonical_url = ? WHERE id = ?')
  for (const r of db()
    .prepare('SELECT id, url, canonical_url FROM items WHERE url IS NOT NULL AND (deleted_at IS NULL OR trashed = 1)')
    .all()) {
    const key = canonicalUrl(String(r.url))
    if (key !== r.canonical_url) set.run(key, r.id)
  }
}

// Every link saved more than once, its cards oldest first: by the date each
// carries, then the order they were added in.
export function duplicateGroups(): { userId: string; ids: string[] }[] {
  const groups = new Map<string, { userId: string; ids: string[] }>()
  const rows = db()
    .prepare(
      `SELECT user_id, canonical_url, id FROM items i WHERE deleted_at IS NULL AND canonical_url <> ''
         AND EXISTS (SELECT 1 FROM items d WHERE d.user_id = i.user_id AND d.canonical_url = i.canonical_url
           AND d.deleted_at IS NULL AND d.id <> i.id)
       ORDER BY user_id, canonical_url, created_at, seq`,
    )
    .all()
  for (const r of rows) {
    const key = `${String(r.user_id)} ${String(r.canonical_url)}`
    const group = groups.get(key) ?? { userId: String(r.user_id), ids: [] }
    group.ids.push(String(r.id))
    groups.set(key, group)
  }
  return [...groups.values()]
}
