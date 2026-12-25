// What a save gives the extract call to read: its text and its pictures,
// labelled as EXTRACT_PROMPT names them. Pure, so next-step.ts can ask whether
// an extract has anything to read without importing the job.
import path from 'node:path'
import type { ExtractArgs } from '../ai/extract.ts'
import { UPLOAD_DIR } from '../config.ts'
import type { Item } from '../core/db/items.ts'
import { isMarkdown, plainText } from '@kothai/api/markdown'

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
  // An episode's show notes say what it names. Its first ten minutes name its
  // sponsors.
  const read = item.audioUrl ? '' : (isMarkdown(source) ? plainText(body) : body).slice(0, READ_CHARS)
  const text = (item.type === 'note' ? [item.note, read] : [item.siteTitle, item.siteText, read])
    .filter(Boolean)
    .join('\n\n')
  if (item.type === 'pdf') return { text, pictures: [] }
  if (item.type === 'image') {
    // The thumbnail: an original can be 25 MB, over the vision call's 20 MB, or
    // an animated GIF, which it refuses. Each answered 400 twice and the save
    // failed for good.
    const file = item.thumb ?? item.original
    return { text, pictures: file ? [{ absPath: uploaded(file.name), label: 'Picture' }] : [] }
  }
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
