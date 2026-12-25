// What of an item is searchable. One function decides it, for words and for
// meaning alike: there used to be three lists of fields, and each time one
// gained a field the others were forgotten.
import type { Found } from '../core/db/found.ts'
import type { Item } from '../core/db/items.ts'
import type { Passage } from '../core/db/passages.ts'
import { fenceStep } from '@kothai/api/fence'
import { highlightWords } from '@kothai/api/highlights'
import { isMarkdown, plainText } from '@kothai/api/markdown'
import { tidy } from '../find/words.ts'

const PIECE = 1200
const OVERLAP = 150
// Where a piece may end early rather than run to its full length.
const SENTENCE_END = /[.!?…。！？؟۔।][)"'”’»\]]*(?=\s|$)|[。！？]|\n/g

export function passagesFor(item: Item): Passage[] {
  const card = [
    item.title,
    item.summary,
    item.points,
    item.siteTitle,
    item.siteText,
    item.account,
    item.url,
    item.tags.join(' '),
  ].filter(s => s?.trim())
  // An article is stored as Markdown: split as it is, a search for "files" found
  // every one with a picture, and a link's host found the page that linked it.
  const { source, text = '' } = item.content ?? {}
  const body = isMarkdown(source) ? article(text) : source === 'file' ? paged(text) : split(text)
  const words = highlightWords(text)
  const passages = [
    // A site's title is very often the item's own; once is enough.
    { kind: 'card' as const, text: [...new Set(card)].join('\n') },
    { kind: 'note' as const, text: item.note },
    // Next to the note, as the person's own too: Ask reads an item's passages in
    // this order. An article's quote is Markdown, like its body, and a raw
    // slice of it: its words are read from the parsed article (highlights.ts).
    ...item.highlights.map(h => ({
      kind: 'highlight' as const,
      text: isMarkdown(source) ? words(h) : h.quote,
      at: h.start ?? undefined,
      page: h.page ?? undefined,
    })),
    { kind: 'image' as const, text: item.imageText ?? '' },
    ...item.found.map(f => ({ kind: 'found' as const, text: foundText(f), foundId: f.id })),
    ...body.map(piece => ({ kind: 'body' as const, ...piece })),
  ].filter(p => p.text.trim())
  // Each once: a page that repeats itself says nothing new the second time. Not
  // two finds, though, whatever their lines say: each live find has its passage.
  const seen = new Map<string, Passage>()
  for (const p of passages.map((p): Passage => ({ ...p, text: tidy(p.text) }))) {
    const key = p.kind + (p.foundId ?? '') + p.text
    // A highlight whose words are gone sorts last: left to win, it took the
    // place from one with the same words that still had it.
    if (p.at === undefined && seen.get(key)?.at !== undefined) continue
    seen.set(key, p)
  }
  return [...seen.values()]
}

// A find as one line, its kind first, so "café Shanghai" finds the save by its
// words and "coffee in China" by its meaning. A recipe's lines are its own.
export function foundText({ kind, name, city, details: d }: Found): string {
  const tail = (...parts: (string | null | undefined)[]) => {
    const said = parts.filter(Boolean).join(', ')
    return said && ` — ${said}`
  }
  if (kind === 'place') return `Place: ${name}${tail(d.what, d.area, city, d.region, d.country)}`
  if (kind === 'product') return `Product: ${name}${tail(d.brand, d.what)}`
  if (kind === 'link') return `Link: ${name}${tail(d.what, d.url)}`
  if (kind === 'book') return `Book: ${name}${d.author ? ` by ${d.author}` : ''}`
  if (kind === 'film') return [`Film: ${name}${d.year ? ` (${d.year})` : ''}`, d.director].filter(Boolean).join(', ')
  return [
    `Recipe: ${name}`,
    d.ingredients?.length && `Ingredients: ${d.ingredients.join('; ')}`,
    d.steps?.length && `Steps: ${d.steps.join(' ')}`,
  ]
    .filter(Boolean)
    .join('\n')
}

// A piece of the body, and where its first character is in the stored text,
// which is what lets a citation open the place.
interface Piece {
  text: string
  at: number
  page?: number
}

// A PDF's pages are parted by form feeds, and no piece crosses one: a citation
// opens one page. Text with none has no page to give: a PDF read before pages
// were kept has its pages joined by line breaks, and calling it all page 1 would
// send every citation to the wrong one until it is read again.
function paged(text: string): Piece[] {
  if (!text.includes('\f')) return split(text)
  let start = 0
  return text.split('\f').flatMap((leaf, i) => {
    const pieces = split(leaf).map(p => ({ ...p, at: start + p.at, page: i + 1 }))
    start += leaf.length + 1
    return pieces
  })
}

// An article's pieces are whole blocks, so each one's place in the Markdown is
// known: the plain text a piece holds is shorter than what it was made from. A
// short last block or two, a heading say, opens the next piece as well. A block
// too long for one piece is cut as any text is, and each cut opens that block.
function article(markdown: string): Piece[] {
  const pieces: Piece[] = []
  const size = (run: Piece[]) => run.reduce((n, b) => n + b.text.length + 2, -2)
  let run: Piece[] = []
  const emit = () => {
    if (run.length) pieces.push({ text: run.map(b => b.text).join('\n\n'), at: run[0].at })
  }
  for (const block of blocks(markdown)) {
    if (size([...run, block]) > PIECE) {
      emit()
      let from = run.length
      while (from > 0 && size(run.slice(from - 1)) <= OVERLAP) from--
      run = run.slice(from)
      if (size([...run, block]) > PIECE) run = []
    }
    if (block.text.length > PIECE) pieces.push(...split(block.text).map(p => ({ text: p.text, at: block.at })))
    else run.push(block)
  }
  emit()
  return pieces
}

// The Markdown's blocks, parted by blank lines, each as plain text. A blank line
// inside a fence parts nothing: code cut from its opening line would be read as
// Markdown and lose characters, so the fences are the ones plainText sees. The
// parse's blocks would do, but do not say where each one starts.
function blocks(markdown: string): Piece[] {
  const out: Piece[] = []
  let lines: string[] = []
  let start = 0
  let at = 0
  let fence: ReturnType<typeof fenceStep>['fence'] = null
  const flush = () => {
    const text = plainText(lines.join('\n')).trim()
    if (text) out.push({ text, at: start })
    lines = []
  }
  for (const line of markdown.split('\n')) {
    const step = fenceStep(fence, line)
    fence = step.fence
    if (step.kind === 'prose' && !line.trim()) flush()
    else {
      if (!lines.length) start = at
      lines.push(line)
    }
    at += line.length + 1
  }
  flush()
  return out
}

// Long text in pieces of about 1,200 characters, cut at the end of a sentence
// where there is one in the second half, and each starting a little before the
// last one ended, so a thought that straddles the cut is whole in one of them.
function split(text: string): Piece[] {
  const all = text.trim()
  const lead = text.length - text.trimStart().length
  const pieces: Piece[] = []
  let from = 0
  while (all.length - from > PIECE) {
    const to = from + cut(all.slice(from, from + PIECE))
    pieces.push({ text: all.slice(from, to), at: lead + from })
    from = restart(all, to)
  }
  if (from < all.length) pieces.push({ text: all.slice(from), at: lead + from })
  return pieces
}

function cut(window: string): number {
  let end = 0
  for (const m of window.matchAll(SENTENCE_END)) end = m.index + m[0].length
  if (end > PIECE / 2) return end
  const space = window.lastIndexOf(' ')
  if (space > PIECE / 2) return space
  return whole(window, window.length)
}

// The start of the next piece: the overlap, from the beginning of a word.
function restart(all: string, to: number): number {
  const at = to - OVERLAP
  const space = all.slice(at, to).search(/\s/)
  return space === -1 ? whole(all, at) : at + space + 1
}

// Never between the two halves of one character: half an emoji is not valid
// text, and one once took a whole answer down with "Invalid input format".
const whole = (s: string, i: number): number => ((s.codePointAt(i - 1) ?? 0) > 0xffff ? i - 1 : i)
