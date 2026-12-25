// Reads a saved PDF's text in a child process the server can kill (child.ts
// says why a child, and how it is capped).
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ChildFailed, runChild } from './child.ts'

export interface PdfText {
  title: string | null
  text: string
  pages: number
}

const PDF_LIMITS = { heapMb: 256, rssMb: 512, deadlineMs: 60_000, pages: 2_000, chars: 1_000_000 }

type Reason = 'timeout' | 'memory' | 'password' | 'broken'

export class PdfUnreadable extends Error {
  reason: Reason
  constructor(reason: Reason) {
    super(`PDF unreadable: ${reason}`)
    this.reason = reason
  }
}

const reasons: unknown[] = ['timeout', 'memory', 'password', 'broken']

// The child's answer crosses a process boundary from code reading untrusted
// input: anything not shaped like one is a broken read.
function answer(m: unknown): PdfText | Reason {
  if (typeof m !== 'object' || m === null) return 'broken'
  const { ok, title, text, pages, reason } = m as Record<string, unknown>
  if (ok === false) return reasons.includes(reason) ? (reason as Reason) : 'broken'
  if (ok !== true || typeof text !== 'string' || typeof pages !== 'number') return 'broken'
  if (title !== null && typeof title !== 'string') return 'broken'
  return { title, text, pages }
}

// A broken PDF left no trace of why. The child sends pdf.js's message, which
// goes to the log only: the person is told the PDF could not be read. Cut
// short, since it comes from code reading untrusted input.
function logBroken(path: string, m: unknown) {
  const detail = typeof m === 'object' && m !== null ? (m as Record<string, unknown>).detail : undefined
  console.error(`[pdf] could not read ${path}: ${String(detail ?? 'an answer not shaped like one').slice(0, 300)}`)
}

// Reads the file at `path` in a child process. `child` and `limits` exist
// for tests only.
export function readPdf(
  path: string,
  opts: { child?: string; limits?: Partial<typeof PDF_LIMITS> } = {},
): Promise<PdfText> {
  const limits = { ...PDF_LIMITS, ...opts.limits }
  const { pages, chars } = limits
  return runChild(opts.child ?? fileURLToPath(new URL('./pdf-child.ts', import.meta.url)), {
    args: [path, JSON.stringify({ pages, chars })],
    limits,
  }).then(
    m => {
      const got = answer(m)
      if (got === 'broken') logBroken(path, m)
      if (typeof got === 'string') throw new PdfUnreadable(got)
      return got
    },
    (e: ChildFailed) => {
      throw new PdfUnreadable(e.reason)
    },
  )
}

// Draws those of `pages` that hold pictures into `dir`, and answers with the ones it
// drew, in order, each with its `leaves`: the page without its margin, or the two
// that face each other on it. What it drew is taken from the folder and not from the child's
// word: one killed for memory on page 30 has drawn 29.
export async function drawPages(
  path: string,
  dir: string,
  pages: number[],
  limits: Partial<typeof PDF_LIMITS> = {},
): Promise<{ page: number; file: string; leaves: string[] }[]> {
  await runChild(fileURLToPath(new URL('./pdf-pages-child.ts', import.meta.url)), {
    args: [path, dir, JSON.stringify(pages)],
    limits: { ...PDF_LIMITS, ...limits },
  }).then(
    m => {
      if ((m as { ok?: unknown } | null)?.ok !== true) logBroken(path, m)
    },
    (e: ChildFailed) => console.error(`[pdf] stopped drawing ${path}: ${e.reason}`),
  )
  const names = (await readdir(dir)).sort()
  return names
    .flatMap(name => {
      const page = Number(/^(\d+)\.jpg$/.exec(name)?.[1])
      const leaves = names.filter(n => n.startsWith(`${page}-`) && n.endsWith('.jpg')).map(n => join(dir, n))
      return page ? [{ page, file: join(dir, name), leaves }] : []
    })
    .sort((a, b) => a.page - b.page)
}
