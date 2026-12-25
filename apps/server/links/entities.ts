// The words in a scrap of a stranger's HTML. Apart from fetch.ts, which loads
// the picture library: the feed reader's child (lib/feed-child.ts) needs these.

// A number that names no character stays as written: String.fromCodePoint
// threw a RangeError on a typo'd &#99999999;, and every HTML page's <title>
// comes through here, so one typo failed the whole fetch (review of 6e3da16).
// A lone surrogate is no character either.
const codePoint = (entity: string, n: number) =>
  n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? entity : String.fromCodePoint(n)

export function decodeEntities(s: string): string {
  return (s || '')
    .replace(/&#(\d+);/g, (e, n) => codePoint(e, +n))
    .replace(/&#x([0-9a-f]+);/gi, (e, n) => codePoint(e, parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

// Show notes as plain text: a line for each block, no tags. Cut before it is
// read, and each tag's end looked for no further than a tag can run, so a
// megabyte of "<" costs nothing.
const NOTES = 20_000
export const notesText = (html: string): string =>
  decodeEntities(
    html
      .slice(0, NOTES)
      .replace(/<(?:br|\/p|\/li|\/div|\/h[1-6])\b[^<>]{0,200}>/gi, '\n')
      .replace(/<[^<>]{0,2000}>/g, ''),
  )
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
