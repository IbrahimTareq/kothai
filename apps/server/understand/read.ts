// What a saved PDF gives its item: its text, and its title when the file has a
// real one. Needs no model.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { UPLOAD_DIR } from '../config.ts'
import { getItem, patchItem, setContent } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { PdfUnreadable, readPdf } from '../lib/pdf.ts'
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
const JUNK = /^(untitled( document)?|document|microsoft word - .*|[^/\\]*\.(docx?|pdf|indd|tex))$/i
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
  complete(job, () => {
    if (pdf.text.trim()) setContent(job.userId, job.itemId, 'file', pdf.text)
    // Read again now, not as it was before the read: it may have been labelled
    // meanwhile, and a model's title outranks the file's. Nor on a restored or
    // moved library ('boot'), whose titles are settled and may be the person's.
    const keep = job.reason === 'boot' || Boolean(getItem(job.userId, job.itemId)?.labelledAt)
    markRead(job, (!keep && realTitle(pdf.title)) || undefined)
  })
}
