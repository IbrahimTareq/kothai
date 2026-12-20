// What a vision model sees in an item's picture. Persisted, because search and
// Ask both read it: it was once folded into the labelling prompt and thrown
// away, and the text burned into a short video's cover is often the best words
// there are to find it by.
import path from 'node:path'
import * as ai from '../ai/index.ts'
import { DESCRIBE_THUMB_PROMPT } from '../ai/prompts.ts'
import { UPLOAD_DIR } from '../config.ts'
import { getItem, patchItem } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { complete } from './next-step.ts'

export async function describe(job: Job): Promise<void> {
  const item = getItem(job.userId, job.itemId)
  if (!item?.thumb || !ai.roleEnabled('vision')) return void complete(job, () => {})
  const imageText = await ai.describeImage({
    absPath: path.join(UPLOAD_DIR, path.basename(item.thumb.name)),
    prompt: DESCRIBE_THUMB_PROMPT,
  })
  complete(job, () => patchItem(job.userId, item.id, { imageText, describedAt: new Date().toISOString() }))
}
