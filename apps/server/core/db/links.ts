// The item a link belongs to, live or in the trash, whatever form the link
// arrives in.
import { canonicalUrl } from '../../links/canonical.ts'
import { db } from './open.ts'

// The item already saved for a link.
export function findByCanonicalUrl(userId: string, url: string): string | null {
  const key = canonicalUrl(url)
  const row = key
    ? db()
        .prepare(
          'SELECT id FROM items WHERE user_id = ? AND canonical_url = ? AND deleted_at IS NULL ORDER BY seq LIMIT 1',
        )
        .get(userId, key)
    : undefined
  return row ? String(row.id) : null
}

// The one in the trash: the last deleted, when the link was saved and deleted
// more than once.
export function trashedAtLink(userId: string, url: string): string | null {
  const key = canonicalUrl(url)
  const row = key
    ? db()
        .prepare(
          'SELECT id FROM items WHERE user_id = ? AND canonical_url = ? AND trashed = 1 ORDER BY deleted_at DESC, rev DESC LIMIT 1',
        )
        .get(userId, key)
    : undefined
  return row ? String(row.id) : null
}
