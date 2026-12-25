// One thing found in a save: taken off its card when it is wrong, and put back by
// Undo. Answers with the item.
import type { ServerResponse } from 'node:http'
import { setRemoved } from '../core/db/found.ts'
import { transaction } from '../core/db/open.ts'
import { fail } from '../lib/http.ts'
import { answer, reindexed } from './items.ts'

export function handleSetFound(userId: string, res: ServerResponse, id: string, find: string, removed: boolean) {
  const item = transaction(() => (setRemoved(userId, id, Number(find), removed) ? reindexed(userId, id) : null))
  if (!item) return fail(res, 404, 'not_found', 'item or find not found')
  answer(res, item)
}
