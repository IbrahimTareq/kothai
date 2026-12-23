// The last step: a vector for each of an item's passages, when there is an
// embedding model.
import * as ai from '../ai/index.ts'
import { getItem } from '../core/db/items.ts'
import { queue } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropOtherVectors, saveVector, withoutVector } from '../core/db/passages.ts'
import { embedKey } from './embed-key.ts'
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
  if (key) await embed(itemId, key, () => learnTags(userId, key, item.tags))
  complete(job, () => {
    const now = getItem(userId, itemId)
    if (now && now.rev !== item.rev) queue(userId, itemId, 'index', { priority, reason })
    if (key) dropOtherVectors(userId, key)
  })
}

// One passage the model refuses (too long, or a language it rejects) does not
// cost the item the others. The job still fails, so the refusal is seen.
// Exported for scripts/eval-search.ts, so it measures the vectors the app makes.
export async function embed(itemId: string, key: string, learn: () => Promise<void>): Promise<void> {
  let refused: unknown = null
  for (const passage of withoutVector(itemId, key)) {
    try {
      saveVector(passage, key, await ai.embedText(passage.text))
    } catch (e) {
      if ((e as { code?: string }).code !== 'bad_request') throw e
      refused = e
    }
  }
  if (refused) throw refused
  await learn()
}
