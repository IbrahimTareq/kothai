// The extract step: one call for what a save names and shows (ai/extract.ts),
// saved as one change: its finds, imageText, extracted_at, the frames the finds
// were read from, and their passages (complete writes the words).
//
// imageText, what the pictures show, is persisted because search and Ask both
// read it: it was once folded into the labelling prompt and thrown away, and
// the text burned into a short video's cover is often the best words there are
// to find it by (the describe step's reason, which this step replaced).
import { existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import * as ai from '../ai/index.ts'
import { UPLOAD_DIR } from '../config.ts'
import { fileNames, setPictures } from '../core/db/files.ts'
import { replaceFound } from '../core/db/found.ts'
import { getItem, patchItem } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropFoundPassages } from '../core/db/passages.ts'
import { removeUnused } from '../core/uploads.ts'
import { isInstagramPost, isTikTokPost } from '../lib/ytdlp.ts'
import { extractInput } from './extract-input.ts'
import { clearFrames, readFrames } from './frames.ts'
import { complete } from './next-step.ts'

// Named after the time it was taken at, as on disk: a re-extract that keeps the
// same frame keeps the same file.
const frameName = (itemId: string, at: number) => `frame-${itemId}-${Math.round(at * 1000)}.jpg`

export async function extractJob(job: Job): Promise<void> {
  const { userId } = job
  const item = getItem(userId, job.itemId)
  const vision = ai.roleEnabled('vision')
  if (!item || !(vision || ai.roleEnabled('llm'))) return void complete(job, () => {})
  const frames = readFrames(item.id)
  const input = extractInput(item, frames)
  // A picture's file can be gone by the time the call reads it: a frame the
  // start-up sweep took, a cover a restore did not bring back. Sent, it fails
  // the call with a plain ENOENT, and the text's finds are lost with it. With no
  // vision model none is sent: the call reads the text alone, and writes no
  // imageText.
  const pictures = vision ? input.pictures.filter(p => existsSync(p.absPath)) : []
  // An old post read by itself, whose video or slides were never fetched: what it
  // names may be only in those, and Look can still go and see.
  const more =
    (job.reason === 'opened' || job.reason === 'backlog') &&
    !frames.length &&
    !item.slides.length &&
    !!item.url &&
    (isTikTokPost(item.url) || (isInstagramPost(item.url) && !(item.type !== 'video' && item.slidesCheckedAt)))
  const answer = await ai.extract({ ...input, pictures })
  // The files this may replace, read before anything replaces them, and the new
  // ones as they come; removeUnused keeps whichever are still in use, as fetch
  // does. So a frame only a removed find came from goes, and every new one
  // when the item was deleted meanwhile.
  const names = fileNames(userId, item.id)
  let saved = false
  try {
    // The bytes before the rows, as fetch does with pictures: a row must never
    // point at a file that is not there yet.
    const cited = [...new Set(answer.items.flatMap(f => (f.frame === null ? [] : [f.frame])))]
    const copies: { n: number; name: string; at: number }[] = []
    for (const n of cited) {
      const { file, at } = frames[n - 1]
      const name = frameName(item.id, at)
      await copyFile(file, path.join(UPLOAD_DIR, name))
      names.push(name)
      copies.push({ n, name, at })
    }
    saved = complete(job, () => {
      dropFoundPassages(item.id)
      const ids = setPictures(
        userId,
        item.id,
        'frame',
        copies.map(c => c.name),
      )
      const kept = new Map(copies.map((c, i) => [c.n, { file: ids[i], at: c.at }]))
      const finds = answer.items.map(({ frame, ...f }) => {
        const k = frame === null ? undefined : kept.get(frame)
        return { ...f, frameAt: k?.at ?? null, frameFile: k?.file ?? null }
      })
      replaceFound(userId, item.id, finds)
      patchItem(userId, item.id, {
        imageText: pictures.length ? answer.imageText : undefined,
        [more ? 'glancedAt' : 'extractedAt']: new Date().toISOString(),
      })
    })
  } finally {
    await removeUnused(names)
    // Kept for a retry when the save did not happen; the start-up sweep takes
    // them once no extract is waiting.
    if (saved || !getItem(userId, item.id)) await clearFrames(item.id)
  }
}
