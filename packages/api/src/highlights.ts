// highlights.ts — where a stored highlight falls in what the reader draws.
//
// A highlight is kept as offsets into the stored text (`contents.text`: the
// Markdown of an article, the plain text of a PDF), the convention search's
// passages use for `at` (apps/server/understand/passages.ts). The parse gives
// each span its offset (markdown.ts), so drawing is cutting spans at the marks.
// Pure and free of React, for the web and the phone alike.

export interface Mark {
  id: string
  start: number
  end: number
}

/** The span at `at` split at every mark boundary inside it, each piece with
 * the id of the mark that covers it. */
export function cut(text: string, at: number, marks: Mark[]): { text: string; at: number; mark: string | null }[] {
  const end = at + text.length
  const inside = (n: number) => n > at && n < end
  const edges = [...new Set(marks.flatMap(m => [m.start, m.end]).filter(inside))].sort((a, b) => a - b)
  const bounds = [at, ...edges, end]
  return bounds.slice(1).map((to, i) => {
    const from = bounds[i]
    const mark = marks.find(m => m.start <= from && m.end >= to)
    return { text: text.slice(from - at, to - at), at: from, mark: mark?.id ?? null }
  })
}

// A page break, or a line holding nothing but spaces between two others. The
// PDF reader joins pages with form feeds (apps/server/lib/pdf-child.ts).
const BREAK = /\f|\n[^\S\n\f]*\n/g

/** A PDF's stored text as paragraphs, each with its page (from 1) and where
 * its first character is in the stored text. Text with no form feed has no
 * page to give: a PDF read before pages were kept has them joined by line
 * breaks, and calling it all page 1 would send every citation to the wrong one
 * (apps/server/understand/passages.ts says the same). */
export function pdfParagraphs(text: string): { page: number | null; at: number; text: string }[] {
  const out: { page: number | null; at: number; text: string }[] = []
  const paged = text.includes('\f')
  let page = 1
  let from = 0
  const take = (to: number) => {
    const raw = text.slice(from, to)
    const words = raw.trim()
    if (words) out.push({ page: paged ? page : null, at: from + raw.length - raw.trimStart().length, text: words })
  }
  for (const m of text.matchAll(BREAK)) {
    take(m.index)
    if (m[0] === '\f') page++
    from = m.index + m[0].length
  }
  take(text.length)
  return out
}
