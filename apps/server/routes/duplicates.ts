// GET /items/duplicates — items that point at the same link, for Settings to
// flag. Only the importer refuses a link that is already saved; POST /items and
// Telegram store whatever arrives, so a link pasted twice is two items.
//
// Read-only on purpose: which copy to keep is the user's call (one may carry
// the tags, note or spaces), so removal goes through the ordinary
// per-item delete.
import type { Duplicates } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import { boardRows, cardsFor } from '../core/db/board.ts'
import { ownerId } from '../core/db/open.ts'
import { canonicalUrl } from '../links/canonical.ts'
import { json } from '../lib/http.ts'

export function handleDuplicates(res: ServerResponse) {
  const u = ownerId()
  const byKey = new Map<string, string[]>()
  for (const { id, url } of boardRows(u)) {
    if (!url) continue
    const key = canonicalUrl(url)
    byKey.set(key, [...(byKey.get(key) ?? []), id])
  }
  const groups = [...byKey.values()]
    .filter(ids => ids.length > 1)
    .map(ids =>
      cardsFor(u, ids)
        .map(({ id, title, url, createdAt }) => ({ id, title, url: url ?? '', createdAt }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    )
  const body: Duplicates = { groups }
  json(res, 200, body)
}
