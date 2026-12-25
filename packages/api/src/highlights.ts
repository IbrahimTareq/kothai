// highlights.ts — where a stored highlight falls in what the reader draws.
//
// A highlight is kept as offsets into the stored text (`contents.text`: the
// Markdown of an article, the plain text of a PDF), the convention search's
// passages use for `at` (apps/server/understand/passages.ts). The parse gives
// each span its offset (markdown.ts), so drawing is cutting spans at the marks.
// Pure and free of React, for the web and the phone alike.

import { type Block, type Inline, type List, isMarkdown, parseMarkdown, plainText } from './markdown.ts'
import type { Passage } from './types.ts'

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
// of every span it covers. A span with no `at` (markdown.ts) has no edge to
// cut, so it is taken whole when the highlight covers what stands on both
// sides of it, and not at all otherwise. A highlight whose words are gone
// (start null) has no offsets into this text, so its quote is all there is;
// so is it for one that covers no placed words (re-anchoring matches the raw
// quote anywhere): listed as "", its row was blank and search dropped it.
export function highlightWords(
  markdown: string,
): (h: { quote: string; start: number | null; end: number | null }) => string {
  let spans: Placed[] | undefined
  return h => {
    if (h.start === null || h.end === null) return plainText(h.quote)
    spans ??= placed(parseMarkdown(markdown), markdown.length)
    const { start, end } = h
    // The spans are in source order and never overlap, so their ends rise too:
    // find the first ending past `start` by halving, not by a walk per highlight
    // (a save holds up to 500, apps/server/core/db/annotations.ts).
    let lo = 0
    let hi = spans.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (spans[mid].to > start) hi = mid
      else lo = mid + 1
    }
    let out = ''
    let line = -1
    // One space where pieces meet across lines, or where both edges bring one:
    // never two.
    const add = (piece: string, on: number) => {
      if (!piece) return
      if (line !== -1 && on !== line && !/\s$/.test(out) && !/^\s/.test(piece)) out += ' '
      out += out.endsWith(' ') && piece.startsWith(' ') ? piece.slice(1) : piece
      line = on
    }
    for (let i = lo; i < spans.length && spans[i].from < end; i++) {
      const s = spans[i]
      if (s.placed) add(s.text.slice(Math.max(start - s.from, 0), Math.min(end, s.to) - s.from), s.line)
      else if (start <= s.from && s.to <= end) add(s.text, s.line)
    }
    return out.trim() ? out : plainText(h.quote)
  }
}

/** The mark's id for the passage a citation opened, drawn apart from the
 * reader's own highlights (which have uuids for ids). */
export const CITED = 'cited'

/** The passage a citation opened, among the item's own passages, and its
 * mark where the saved text is drawn with offsets: an article's or a file's
 * `body` or `highlight` passage. Any other (the card's words, the note, what a
 * model saw in a picture, a reel's captions) has no mark, and is shown apart.
 * Null when the item no longer has it: it opens at the top. Shared by the web
 * (Cited.tsx) and the phone (app/item/[id].tsx), so a citation opens the same
 * words on both. */
export function citedPassage(
  passages: Passage[] | undefined,
  cited: { id: number; text: string | null },
  stored: { text?: string | null; textSource?: string | null },
): { passage: Passage; mark: Mark | null } | null {
  // A cold link (a refresh, an MCP link) has no words to check, so it trusts
  // the id, and can open the wrong passage if that id was given again since.
  // A start of the words is enough: the passage that only partly fit the
  // answer's room was given cut short (clip in find/ask.ts keeps the start, as
  // it is, no marker added), and compared whole its citation opened the top.
  const passage = passages?.find(p => p.id === cited.id && (cited.text === null || p.text.startsWith(cited.text)))
  if (!passage) return null
  const { text, textSource } = stored
  const { at, kind } = passage
  const drawn = isMarkdown(textSource) || textSource === 'file'
  if (!text || !drawn || at === null || (kind !== 'body' && kind !== 'highlight')) return { passage, mark: null }
  const article = isMarkdown(textSource)
  const start = article ? startOf(text, at, passage.text) : at
  const end = passageEnd(text, article, start, passage.text)
  // A transcript's paragraph opens with its time (transcript.ts), which is drawn as
  // a button and not among the words.
  const time = textSource === 'transcript' ? /^\[[\d:]+\] /.exec(text.slice(start, start + 16)) : null
  return { passage, mark: { id: CITED, start: start + (time?.[0].length ?? 0), end } }
}

// An article block longer than one piece is cut, and every cut is given the
// block's start (understand/passages.ts): citing its third cut marked the
// first one's words. So the cut's opening words are looked for from there,
// within the block, and failing that it opens the block.
function startOf(markdown: string, at: number, words: string): number {
  const end = markdown.indexOf('\n\n', at)
  const block = markdown.slice(at, end < 0 ? markdown.length : end)
  const opening = words.split(/\s+/).filter(Boolean).slice(0, 6)
  const found = new RegExp(opening.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')).exec(block)
  return found ? at + found.index : at
}

/** Where a passage starting at `at` of the stored text ends: once as many
 * letters as its words hold have been passed. Counted without spaces, since a
 * passage is tidied and its blocks joined; and an article's words are read
 * from the Markdown's spans, whose links and emphasis run longer than the
 * words they hold (apps/server/understand/passages.ts). */
function passageEnd(stored: string, article: boolean, at: number, words: string): number {
  const letters = (s: string) => s.replace(/\s/g, '').length
  let left = letters(words)
  const spans = article
    ? placed(parseMarkdown(stored), stored.length)
    : [{ text: stored, from: 0, to: stored.length, placed: true }]
  for (const s of spans) {
    if (s.to <= at) continue
    if (!s.placed) {
      left -= letters(s.text)
      if (left <= 0) return s.to
      continue
    }
    for (let i = Math.max(at - s.from, 0); i < s.text.length; i++)
      if (/\S/.test(s.text[i]) && --left <= 0) return s.from + i + 1
  }
  return stored.length
}

// A span and the line it is drawn on: each block and each hard break starts a
// new one, which the list shows as a space. A placed span is the source at
// [from, to); one with no `at` lies somewhere between the placed spans either
// side of it, from the end of the one before to the start of the one after.
interface Placed {
  text: string
  from: number
  to: number
  line: number
  placed: boolean
}

function placed(blocks: Block[], length: number): Placed[] {
  const out: Placed[] = []
  let line = 0
  const push = (text: string, at: number | undefined, on: number) =>
    out.push({
      text,
      from: at ?? 0,
      to: at === undefined ? length : at + text.length,
      line: on,
      placed: at !== undefined,
    })
  const inline = (spans: Inline[]) => {
    for (const s of spans) {
      if (s.kind === 'br') line++
      else if (s.kind === 'strong' || s.kind === 'em') inline(s.spans)
      else push(s.text, s.at, line)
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
      else if (b.kind === 'pre') push(b.text, b.at, line++)
    }
  }
  walk(blocks)
  // Bound each unplaced span by its placed neighbours, one pass each way.
  let before = 0
  for (const s of out) {
    if (s.placed) before = s.to
    else s.from = before
  }
  let after = length
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].placed) after = out[i].from
    else out[i].to = after
  }
  return out
}
