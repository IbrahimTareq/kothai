// Makes an item findable: its passages and their words at once, then a vector
// for each passage when there is an embedding model.
import * as ai from '../ai/index.ts'
import { getItem } from '../core/db/items.ts'
import { queue } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropOtherVectors, replacePassages, saveVector, withoutVector } from '../core/db/passages.ts'
import { embedKey } from './embed-key.ts'
import { complete } from './next-step.ts'
import { passagesFor } from './passages.ts'
import { learnTags } from './tag-match.ts'

export async function indexItem(job: Job): Promise<void> {
  const { userId, itemId, priority, reason } = job
  const item = getItem(userId, itemId)
  if (!item) return void complete(job, () => {})
  // Saved before any model is asked, so a provider that is down, or refuses
  // this text, never keeps an item from being found by its words.
  replacePassages(userId, itemId, passagesFor(item))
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
async function embed(itemId: string, key: string, learn: () => Promise<void>): Promise<void> {
  let refused: unknown = null
  for (const { id, text } of withoutVector(itemId, key)) {
    try {
      saveVector(id, key, await ai.embedText(text))
    } catch (e) {
      if ((e as { code?: string }).code !== 'bad_request') throw e
      refused = e
    }
  }
  if (refused) throw refused
  await learn()
}
