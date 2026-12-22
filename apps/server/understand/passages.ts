// What of an item is searchable. One function decides it, for words and for
// meaning alike: there used to be three lists of fields, and each time one
// gained a field the others were forgotten.
import type { Item } from '../core/db/items.ts'
import type { Passage } from '../core/db/passages.ts'
import { plainText } from '../links/article.ts'
import { tidy } from '../find/words.ts'

const PIECE = 1200
const OVERLAP = 150
// Where a piece may end early rather than run to its full length.
const SENTENCE_END = /[.!?…。！？؟۔।][)"'”’»\]]*(?=\s|$)|[。！？]|\n/g

export function passagesFor(item: Item): Passage[] {
  const card = [
    item.title,
    item.summary,
    item.siteTitle,
    item.siteText,
    item.account,
    item.url,
    item.tags.join(' '),
  ].filter(s => s?.trim())
  // An article is stored as Markdown: split as it is, a search for "files" found
  // every one with a picture, and a link's host found the page that linked it.
  const { source, text = '' } = item.content ?? {}
  const body = source === 'article' ? plainText(text) : text
  const passages = [
    // A site's title is very often the item's own; once is enough.
    { kind: 'card' as const, text: [...new Set(card)].join('\n') },
    { kind: 'note' as const, text: item.note },
    { kind: 'image' as const, text: item.imageText ?? '' },
    ...split(body).map(text => ({ kind: 'body' as const, text })),
  ].filter(p => p.text.trim())
  const seen = new Map(passages.map(p => ({ ...p, text: tidy(p.text) })).map(p => [p.kind + p.text, p]))
  // Each once: a page that repeats itself says nothing new the second time.
  return [...seen.values()]
}

// Long text in pieces of about 1,200 characters, cut at the end of a sentence
// where there is one in the second half, and each starting a little before the
// last one ended, so a thought that straddles the cut is whole in one of them.
function split(text: string): string[] {
  const all = text.trim()
  const pieces: string[] = []
  let from = 0
  while (all.length - from > PIECE) {
    const to = from + cut(all.slice(from, from + PIECE))
    pieces.push(all.slice(from, to))
    from = restart(all, to)
  }
  if (from < all.length) pieces.push(all.slice(from))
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
