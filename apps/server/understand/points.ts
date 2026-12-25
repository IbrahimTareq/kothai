// Key points for a long article or PDF, from a language model. Written once
// for a text: again only when it changes.
import * as ai from '../ai/index.ts'
import { getItem, patchItem } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { complete, longText } from './next-step.ts'
import { localModel, windowsOf } from './windows.ts'

// The opening of a long text says what it is about, and a whole book would be
// paid for by the token.
const READ_CHARS = 12_000
// But not of what was said: about four hours of it, 50,000 tokens.
const SPOKEN_CHARS = 200_000

export async function pointsJob(job: Job): Promise<void> {
  const { userId } = job
  const item = getItem(userId, job.itemId)
  const text = item && longText(item)
  if (!text || !ai.roleEnabled('llm')) return void complete(job, () => {})
  const spoken = item?.content?.source === 'transcript'
  const points = await ai.keyPoints(
    spoken ? windowsOf(text, localModel() ? READ_CHARS : SPOKEN_CHARS) : text.slice(0, READ_CHARS),
  )
  complete(job, () => {
    // The text changed while the model was reading it: still owed, from what
    // there is to read now.
    const now = getItem(userId, job.itemId)
    if (!now || longText(now) !== text) return
    // Marked even with none: left unmarked, the same text was asked for again.
    patchItem(userId, job.itemId, { points: points.join('\n'), pointedAt: new Date().toISOString() })
  })
}
