// What is found in a save: looked for when asked, and one that is wrong taken off
// its card, and put back by Undo. Answers with the item.
import type { ServerResponse } from 'node:http'
import { roleEnabled } from '../ai/index.ts'
import { setRemoved } from '../core/db/found.ts'
import { getItem } from '../core/db/items.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { fail } from '../lib/http.ts'
import { isInstagramPost, isTikTokPost } from '../lib/ytdlp.ts'
import { answer, reindexed } from './items.ts'

export function handleSetFound(userId: string, res: ServerResponse, id: string, find: string, removed: boolean) {
  const item = transaction(() => (setRemoved(userId, id, Number(find), removed) ? reindexed(userId, id) : null))
  if (!item) return fail(res, 404, 'not_found', 'item or find not found')
  answer(res, item)
}

// "Look in its pictures": a save from before a model read them, which Kothai never
// has one do by itself (queueNext). Slides already here are read as they are, a
// post that has since gone included; anything else on Instagram or TikTok is
// fetched again first, for its video's frames.
export function handleLook(userId: string, res: ServerResponse, id: string) {
  if (!roleEnabled('vision'))
    return fail(res, 409, 'vision_off', 'Connect a vision model in Settings to read pictures.')
  const item = getItem(userId, id)
  if (item && !item.extractedAt) {
    const post = item.url && (isInstagramPost(item.url) || isTikTokPost(item.url)) && !item.slides.length
    queue(userId, id, post ? 'fetch' : 'extract', { priority: PRIORITY.waitedFor, reason: 'save' })
  }
  answer(res, getItem(userId, id))
}
