// highlights.ts — where a stored highlight falls in what the reader draws.
//
// A highlight is kept as offsets into the stored text (`contents.text`: the
// Markdown of an article, the plain text of a PDF), the convention search's
// passages use for `at` (apps/server/understand/passages.ts). The parse gives
// each span its offset (markdown.ts), so drawing is cutting spans at the marks.
// Pure and free of React, for the web and the phone alike.

import { type Block, type Inline, type List, parseMarkdown, plainText } from './markdown.ts'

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

/** What to list for each highlight of an article: the words the reader saw
 * between its offsets, taken from the parsed article. */
// The list showed plainText(quote), and a quote is a raw slice of the
// Markdown: one that began on a link's first word listed its address
// ("the words](https://b.example/x) and more"), one that ended on bold words
// kept the opening "**", and code was read as prose. Half a construct cannot
// be parsed, so the whole article is, once, and each highlight takes the part
// of every span it covers. A span with no `at` (markdown.ts) has no place to
// cover and gives nothing. A highlight whose words are gone (start null) has
// no offsets into this text, so its quote is all there is.
export function highlightWords(
  markdown: string,
): (h: { quote: string; start: number | null; end: number | null }) => string {
  let spans: Placed[] | undefined
  return h => {
    if (h.start === null || h.end === null) return plainText(h.quote)
    spans ??= placed(parseMarkdown(markdown))
    const { start, end } = h
    // The spans are in source order and never overlap, so their ends rise too:
    // find the first ending past `start` by halving, not by a walk per highlight
    // (a save holds up to 500, apps/server/core/db/annotations.ts).
    let lo = 0
    let hi = spans.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (spans[mid].at + spans[mid].text.length > start) hi = mid
      else lo = mid + 1
    }
    let out = ''
    let line = -1
    for (let i = lo; i < spans.length && spans[i].at < end; i++) {
      const s = spans[i]
      if (line !== -1 && s.line !== line) out += ' '
      out += s.text.slice(Math.max(start - s.at, 0), Math.min(end, s.at + s.text.length) - s.at)
      line = s.line
    }
    return out
  }
}

// A span with a place in the source, and the line it is drawn on: each block
// and each hard break starts a new one, which the list shows as a space.
interface Placed {
  text: string
  at: number
  line: number
}

function placed(blocks: Block[]): Placed[] {
  const out: Placed[] = []
  let line = 0
  const inline = (spans: Inline[]) => {
    for (const s of spans) {
      if (s.kind === 'br') line++
      else if (s.kind === 'strong' || s.kind === 'em') inline(s.spans)
      else if (s.at !== undefined) out.push({ text: s.text, at: s.at, line })
    }
  }
  const block = (spans: Inline[]) => {
    inline(spans)
    line++
  }
  const list = (l: List) => {
    for (const item of l.items) {
      block(item.spans)
      if (item.sub) list(item.sub)
    }
  }
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.kind === 'p' || b.kind === 'h') block(b.spans)
      else if (b.kind === 'ul' || b.kind === 'ol') list(b)
      else if (b.kind === 'quote') walk(b.blocks)
      else if (b.kind === 'pre' && b.at !== undefined) out.push({ text: b.text, at: b.at, line: line++ })
    }
  }
  walk(blocks)
  return out
}
