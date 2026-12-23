// The last step: a vector for each of an item's passages, when there is an
// embedding model.
import * as ai from '../ai/index.ts'
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { queue } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropOtherVectors, saveVector, withoutVector } from '../core/db/passages.ts'
import { floorDue, measureFloor } from '../find/floor.ts'
import { embedKey, searchKey } from './embed-key.ts'
import { complete } from './next-step.ts'
import { learnTags } from './tag-match.ts'
import { writeWords } from './words.ts'

export async function indexItem(job: Job): Promise<void> {
  const { userId, itemId, priority, reason } = job
  const item = getItem(userId, itemId)
  if (!item) return void complete(job, () => {})
  // Saved before any model is asked, so a provider that is down, or refuses
  // this text, never keeps an item from being found by its words.
  writeWords(userId, itemId)
  const key = embedKey(userId)
  if (key) await embed(item, key, () => learnTags(userId, key, item.tags))
  complete(job, () => {
    const now = getItem(userId, itemId)
    if (now && now.rev !== item.rev) queue(userId, itemId, 'index', { priority, reason })
    if (key) dropOtherVectors(userId, key)
  })
  // Once the library is indexed for this key, and again as it grows. Not
  // awaited, and never thrown into this job: the item is indexed either way,
  // and until a floor is stored meaning simply waits (find/query.ts).
  const ready = searchKey(userId)
  if (ready && floorDue(userId, ready))
    measureFloor(userId, ready).catch(e => console.error('[floor] not measured:', e instanceof Error ? e.message : e))
}

// One passage the model refuses (too long, or a language it rejects) does not
// cost the item the others. The job still fails, so the refusal is seen.
// Exported for scripts/eval-search.ts, so it measures the vectors the app makes.
export async function embed(item: Pick<Item, 'id' | 'title'>, key: string, learn: () => Promise<void>): Promise<void> {
  let refused: unknown = null
  for (const passage of withoutVector(item.id, key)) {
    // Only a body paragraph can be about something it never names.
    const title = passage.kind === 'body' ? item.title : undefined
    try {
      saveVector({ ...passage, title }, key, await ai.embedText(passage.text, { title }))
    } catch (e) {
      if ((e as { code?: string }).code !== 'bad_request') throw e
      refused = e
    }
  }
  if (refused) throw refused
  await learn()
}
