// The extract step: one call for what a save names and shows (ai/extract.ts),
// saved as one change: its finds, imageText, extracted_at, the frames the finds
// were read from, and their passages (complete writes the words).
import { existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import * as ai from '../ai/index.ts'
import type { ExtractArgs } from '../ai/extract.ts'
import { UPLOAD_DIR } from '../config.ts'
import { fileNames, setFrames } from '../core/db/files.ts'
import { replaceFound } from '../core/db/found.ts'
import { getItem, patchItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropFoundPassages } from '../core/db/passages.ts'
import { removeUnused } from '../core/uploads.ts'
import { plainText } from '@kothai/api/markdown'
import { clearFrames, readFrames } from './frames.ts'
import { complete } from './next-step.ts'

// As key points: the opening of a long text says what it names, and a whole
// book would be paid for by the token.
const READ_CHARS = 12_000

const uploaded = (name: string) => path.join(UPLOAD_DIR, path.basename(name))
const clock = (at: number) => `${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, '0')}`

// What the model is given to read. The person's own note on a link is not the
// post: given it, the model would list what they wrote about it as things the
// post names. A note's text is the note.
export function extractInput(item: Item, frames: { file: string; at: number }[]): ExtractArgs {
  const { source, text: body = '' } = item.content ?? {}
  const read = (source === 'article' ? plainText(body) : body).slice(0, READ_CHARS)
  const text = (item.type === 'note' ? [item.note, read] : [item.siteTitle, item.siteText, read])
    .filter(Boolean)
    .join('\n\n')
  if (item.type === 'pdf') return { text, pictures: [] }
  if (item.type === 'image')
    return { text, pictures: item.original ? [{ absPath: uploaded(item.original.name), label: 'Picture' }] : [] }
  // A deck's slides are the post; its cover is the first of them again.
  if (item.slides.length)
    return { text, pictures: item.slides.map((s, i) => ({ absPath: uploaded(s.name), label: `Slide ${i + 1}` })) }
  return {
    text,
    pictures: [
      ...(item.thumb ? [{ absPath: uploaded(item.thumb.name), label: 'Cover' }] : []),
      ...frames.map((f, i) => ({ absPath: f.file, label: `Frame ${i + 1} at ${clock(f.at)}`, frame: i + 1 })),
    ],
  }
}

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
      await copyFile(file, uploaded(name))
      names.push(name)
      copies.push({ n, name, at })
    }
    saved = complete(job, () => {
      dropFoundPassages(item.id)
      const ids = setFrames(
        userId,
        item.id,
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
        extractedAt: new Date().toISOString(),
      })
    })
  } finally {
    await removeUnused(names)
    // Kept for a retry when the save did not happen; the start-up sweep takes
    // them once no extract is waiting.
    if (saved || !getItem(userId, item.id)) await clearFrames(item.id)
  }
}
