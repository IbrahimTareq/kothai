// Highlights: passages of an item's saved text that its person marked. `start`
// and `end` are offsets into contents.text as stored, and the quote is kept
// with the text around it, because offsets alone point at other words once a
// re-fetch or a re-read changes the text.
import { randomUUID } from 'node:crypto'
import { getItem, touchItem } from './items.ts'
import type { ContentSource } from './items.ts'
import { db, transaction } from './open.ts'

export interface Highlight {
  id: string
  quote: string
  start: number | null // null, as `end` is: the quote is no longer in the text
  end: number | null
  page: number | null // PDFs only: the page the quote starts on
}

const CONTEXT = 32
// Both guard against a request nobody selecting text by hand would send.
const MAX_QUOTE = 2_000
const MAX_HIGHLIGHTS = 500

const pageOf = (source: ContentSource, text: string, start: number | null): number | null =>
  source === 'file' && start !== null ? text.slice(0, start).split('\f').length : null

// A highlight that overlaps others takes them in, so none ever overlap.
export function addHighlight(
  userId: string,
  itemId: string,
  start: number,
  end: number,
): Highlight | 'too_many' | 'bad_range' | 'not_readable' {
  return transaction(() => {
    const item = getItem(userId, itemId)
    const content = item?.content
    if (!item || (content?.source !== 'article' && content?.source !== 'file')) return 'not_readable'
    const { source, text } = content
    // Whole numbers only: slice() would truncate 0.5 and the fraction be stored.
    const whole = Number.isInteger(start) && Number.isInteger(end)
    if (!whole || start < 0 || start >= end || end > text.length || end - start > MAX_QUOTE) return 'bad_range'
    if (item.highlights.length >= MAX_HIGHLIGHTS) return 'too_many'
    let from = start
    let to = end
    const remove = db().prepare('DELETE FROM annotations WHERE id = ?')
    for (const h of item.highlights) {
      if (h.start === null || h.end === null || h.start >= end || h.end <= start) continue
      from = Math.min(from, h.start)
      to = Math.max(to, h.end)
      remove.run(h.id)
    }
    const made = {
      id: randomUUID(),
      quote: text.slice(from, to),
      start: from,
      end: to,
      page: pageOf(source, text, from),
    }
    db()
      .prepare(
        `INSERT INTO annotations (id, user_id, item_id, quote, prefix, suffix, start, "end", page, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        made.id,
        userId,
        itemId,
        made.quote,
        text.slice(Math.max(0, from - CONTEXT), from),
        text.slice(to, to + CONTEXT),
        from,
        to,
        made.page,
        new Date().toISOString(),
      )
    touchItem(userId, itemId)
    return made
  })
}

export function removeHighlight(userId: string, itemId: string, id: string): boolean {
  return transaction(() => {
    const gone = db()
      .prepare('DELETE FROM annotations WHERE id = ? AND item_id = ? AND user_id = ?')
      .run(id, itemId, userId).changes
    if (gone) touchItem(userId, itemId)
    return gone > 0
  })
}

// For a card folded into another (merge-duplicates.ts), which reanchors them
// against the other's text. Touched here: nothing else about the kept card may
// change, and a phone would then never hear of its new highlights.
export function moveHighlights(userId: string, from: string, to: string): void {
  const moved = db()
    .prepare('UPDATE annotations SET item_id = ? WHERE item_id = ? AND user_id = ?')
    .run(to, from, userId).changes
  if (moved) touchItem(userId, to)
}

// How many characters two strings share, counted from their starts or their ends.
function shared(a: string, b: string, fromEnd: boolean): number {
  const at = (s: string, i: number) => s[fromEnd ? s.length - 1 - i : i]
  let n = 0
  while (n < a.length && n < b.length && at(a, n) === at(b, n)) n++
  return n
}

// Where a highlight's quote is in `text` now, or null. Exact matches only.
export function anchor(
  text: string,
  { quote, prefix, suffix, start }: { quote: string; prefix: string; suffix: string; start: number | null },
): number | null {
  // startsWith reads a null position as 0.
  if (start !== null && text.startsWith(quote, start)) return start
  let best: number | null = null
  let score = -1
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) {
    const after = i + quote.length
    const match =
      shared(prefix, text.slice(Math.max(0, i - prefix.length), i), true) +
      shared(suffix, text.slice(after, after + suffix.length), false)
    if (match > score) {
      best = i
      score = match
    }
  }
  return best
}

// After an item's text has changed. A quote that is gone keeps its row, with no
// position, and is found again if a later text has it.
export function reanchor(userId: string, itemId: string, text: string): void {
  const source = db().prepare('SELECT source FROM contents WHERE item_id = ?').get(itemId)?.source as ContentSource
  const set = db().prepare('UPDATE annotations SET start = ?, "end" = ?, page = ? WHERE id = ?')
  const rows = db()
    .prepare('SELECT id, quote, prefix, suffix, start FROM annotations WHERE item_id = ? AND user_id = ?')
    .all(itemId, userId)
  for (const r of rows) {
    const quote = String(r.quote)
    const found = anchor(text, {
      quote,
      prefix: String(r.prefix),
      suffix: String(r.suffix),
      start: r.start === null ? null : Number(r.start),
    })
    set.run(found, found === null ? null : found + quote.length, pageOf(source, text, found), String(r.id))
  }
}
