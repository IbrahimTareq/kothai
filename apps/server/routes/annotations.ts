// Highlights on one item: marking a passage of its saved text, and taking the
// mark off again. Both answer with the whole item, whose other highlights the
// change may have merged.
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { addHighlight, removeHighlight } from '../core/db/annotations.ts'
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { fail, readBodyAs } from '../lib/http.ts'
import { writeWords } from '../understand/words.ts'
import { answer } from './items.ts'

const REFUSED = {
  bad_range: ['bad_range', 'That selection is not a passage of the saved text, or is too long to highlight.'],
  not_readable: ['not_readable', 'Only an article or a PDF can be highlighted.'],
  too_many: ['too_many_highlights', 'This item has as many highlights as it can hold. Remove one first.'],
} as const

// A highlight is searched as a note is, so the index follows it the same way.
// Inside the caller's transaction: a mark must not be saved and left unfindable.
function reindexed(userId: string, id: string): Item | null {
  writeWords(userId, id)
  queue(userId, id, 'index', { priority: PRIORITY.edit, reason: 'tag-edit' })
  return getItem(userId, id)
}

export async function handleAddHighlight(userId: string, req: IncomingMessage, res: ServerResponse, id: string) {
  const { start, end } = await readBodyAs(req, bodies.addHighlight)
  const out = transaction(() => {
    // Asked first: addHighlight calls an unknown item not_readable.
    if (!getItem(userId, id)) return null
    const made = addHighlight(userId, id, start, end)
    return typeof made === 'string' ? made : reindexed(userId, id)
  })
  if (typeof out !== 'string') return answer(res, out)
  const [code, message] = REFUSED[out]
  fail(res, 400, code, message)
}

export function handleRemoveHighlight(userId: string, res: ServerResponse, id: string, hid: string) {
  // Not asked first whether the item is there: removeHighlight takes nothing
  // from one that is unknown or in the trash, which keeps its highlights.
  const item = transaction(() => (removeHighlight(userId, id, hid) ? reindexed(userId, id) : null))
  if (!item) return fail(res, 404, 'not_found', 'item or highlight not found')
  answer(res, item)
}
