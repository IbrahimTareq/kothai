// What a saved PDF gives its item: its text, and its title when the file has a
// real one. Needs no model, but for pages that are pictures of words.
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import * as ai from '../ai/index.ts'
import { UPLOAD_DIR } from '../config.ts'
import { setThumb } from '../core/db/files.ts'
import { getItem, patchItem, setContent } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { aiLimit } from '../core/jobs.ts'
import { removeUnused } from '../core/uploads.ts'
import { drawPages, type PdfText, PdfUnreadable, readPdf } from '../lib/pdf.ts'
import { shrinkThumb } from '../links/fetch.ts'
import { complete } from './next-step.ts'

// What the person is told. None of these passes by trying again, so the job
// gives up at once rather than reading a hostile file five more times.
const WHY = {
  timeout: 'This PDF took too long to read.',
  memory: 'This PDF is too large to read.',
  password: 'This PDF is password-protected.',
  broken: 'This PDF could not be read.',
}

// A PDF's own title is often what its authoring tool filled in, not what the
// document is called. Where it is, the file name says more. Its first line is
// no better: that is usually a running header.
const JUNK =
  /^(untitled( document)?|document|(powerpoint )?presentation\d*|slide \d+|microsoft (word|powerpoint|excel) - .*|[^/\\]*\.(docx?|pptx?|xlsx?|pdf|indd|tex))$/i
const realTitle = (title: string | null): string | null => {
  const t = title?.trim() ?? ''
  return t.length >= 3 && t.length <= 200 && !JUNK.test(t) ? t : null
}

// Marked read even with nothing to read: a PDF left unread is owed its read
// again the moment this one completes, and a missing file looped for ever.
const markRead = (job: Job, title?: string) =>
  patchItem(job.userId, job.itemId, { fetchedAt: new Date().toISOString(), title })

export async function readPdfJob(job: Job): Promise<void> {
  const item = getItem(job.userId, job.itemId)
  const file = item?.original && path.join(UPLOAD_DIR, path.basename(item.original.name))
  if (!file || !existsSync(file)) return void complete(job, () => markRead(job))
  const pdf = await readPdf(file).catch(e => {
    throw e instanceof PdfUnreadable ? Object.assign(new Error(WHY[e.reason]), { transient: false }) : e
  })
  // Not on a restored library: a model reading what was saved before costs money.
  const text = job.reason === 'boot' ? pdf.text : await readPages(job, file, pdf)
  complete(job, () => {
    if (text.trim()) setContent(job.userId, job.itemId, 'file', text)
    // Read again now, not as it was before the read: it may have been labelled
    // meanwhile, and a model's title outranks the file's. Nor on a restored or
    // moved library ('boot'), whose titles are settled and may be the person's.
    const keep = job.reason === 'boot' || Boolean(getItem(job.userId, job.itemId)?.labelledAt)
    markRead(job, (!keep && realTitle(pdf.title)) || undefined)
  })
}

// A scan still has its page number, or a stamp from the scanner.
const FEW = 20
// A call each. The words are cut off here and say so, rather than a scanned book
// being paid for unasked.
const MOST = 40

const PROMPT = `This is one page of a document. Write out all the words on it exactly as printed, in reading order, with a blank line between paragraphs. Where two pages face each other, write the left one first. If there are no words at all, say in one sentence what the page shows, in square brackets. Answer with that alone.`

// The PDF's text, with the pages that are pictures of words (a scan, or slides made
// of photos) read by the vision model where one is on. A picture book of 17 pages was
// saved as "PowerPoint Presentation" with nothing in it and no word on why (2026-12-26).
async function readPages(job: Job, file: string, pdf: PdfText): Promise<string> {
  const texts = pdf.text.split('\f')
  const wordless = texts.flatMap((t, i) => (t.replace(/\s/g, '').length < FEW ? [i + 1] : []))
  if (!wordless.length) return pdf.text
  const dir = await mkdtemp(path.join(tmpdir(), 'kothai-pages-'))
  try {
    const drawn = await drawPages(file, dir, wordless.slice(0, MOST))
    if (drawn[0]?.page === 1) await cover(job, drawn[0].file)
    if (!ai.roleEnabled('vision')) return pdf.text
    const at = aiLimit()
    for (let i = 0; i < drawn.length; i += at)
      await Promise.all(
        drawn.slice(i, i + at).map(async ({ page, file }) => {
          const read = await ai.describeImage({ absPath: file, prompt: PROMPT })
          // One of its own would count as the start of another page (pdf-child.ts).
          if (read.trim()) texts[page - 1] = read.replaceAll('\f', '').trim()
        }),
      )
    if (drawn.length && wordless.length > MOST)
      texts[wordless[MOST] - 1] =
        `[Kothai read the first ${MOST} pages that are pictures. ${wordless.length - MOST} more are in the PDF itself.]`
    return texts.join('\f')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// On the card before its words are, which take a while.
async function cover({ userId, itemId }: Job, file: string) {
  // Without its margin: a cover laid to one side of a slide was half white.
  const { data, ext, width, height } = await shrinkThumb(await sharp(file).trim().toBuffer())
  const name = `meta-${itemId}.${ext}`
  await writeFile(path.join(UPLOAD_DIR, name), data)
  setThumb(userId, itemId, { name, ratio: Math.round((width / height) * 1000) / 1000 })
  await removeUnused([name]) // deleted meanwhile
}
