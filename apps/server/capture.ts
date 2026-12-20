// The one save path: an item written immediately with heuristic metadata, and
// its first job queued behind it. Extracted from the route when
// Telegram capture arrived needing the identical sequence — a second copy
// would have drifted the first time either side changed.
import * as ai from './ai/index.ts'
import { addItem, getItem } from './core/db/items.ts'
import type { Item } from './core/db/items.ts'
import { PRIORITY, queue } from './core/db/jobs.ts'
import { transaction } from './core/db/open.ts'
import { writeWords } from './understand/words.ts'

// `url` has already passed ai.isLikelyUrl: each caller refuses anything else
// in its own words (a 400 on POST /items, a reply in Telegram).
export function saveCapture(
  userId: string,
  {
    url,
    note = '',
  }: {
    url: string
    // Clipped as an edit of it is (routes/items.ts).
    note?: string
  },
): Item {
  const u = userId
  // The item and its first job together: a server killed between the two would
  // otherwise leave a save that nothing ever fetches.
  return transaction(() => {
    const { id } = addItem(u, {
      type: ai.heuristicType(url),
      title: ai.deriveTitle(url),
      url,
      note: note.slice(0, 4000),
    })
    // Labelled here rather than in the route, so a Telegram save counts as a
    // save too: both arrive through this function.
    queue(u, id, 'fetch', { priority: PRIORITY.now, reason: 'save' })
    writeWords(u, id)
    const saved = getItem(u, id)
    if (!saved) throw new Error('the new item is gone')
    return saved
  })
}
