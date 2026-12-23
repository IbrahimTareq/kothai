// How Kothai's Markdown marks fenced and quoted lines: parseMarkdown and
// plainText (markdown.ts) read them by these, and so does the server's passage
// splitter (apps/server/understand/passages.ts).

const FENCE = /^\s*(```|~~~)(.*)$/
// Only a bare run of the opening marker closes a fence: "```js" inside one is code.
const CLOSE: Record<string, RegExp> = { '`': /^\s*`{3,}\s*$/, '~': /^\s*~{3,}\s*$/ }
const QUOTE = /^ {0,3}> ?/
const QUOTE_MARKS = /^(?:>\s?)*/

// A fence still open: the quote prefix it sits under and its closing rule.
interface Fence {
  prefix: string
  close: RegExp
}

/** Read one line for fenced code: the fence open after it, and whether the line
 * is prose, one of a fence's own two lines, or code. `text` is the line without
 * its quote marks; inside a fence only the prefix it opened under comes off,
 * never a `>` of the code's own. */
// With a fence rule of its own, "```" only, the splitter cut "~~~" code at a
// blank line, and the half without its opening line was read as Markdown and
// lost characters.
function fenceStep(
  fence: Fence | null,
  line: string,
): { fence: Fence | null; kind: 'prose' | 'fence' | 'code'; text: string } {
  // A quote ends at its first line without a ">", and code opened in it too.
  if (fence && (!fence.prefix || QUOTE.test(line))) {
    const { prefix, close } = fence
    const code = line.startsWith(prefix) ? line.slice(prefix.length) : line === prefix.trimEnd() ? '' : line
    return close.test(code) ? { fence: null, kind: 'fence', text: code } : { fence, kind: 'code', text: code }
  }
  const bare = line.replace(QUOTE_MARKS, '')
  const open = FENCE.exec(bare)
  if (!open || open[2].includes(open[1][0])) return { fence: null, kind: 'prose', text: bare }
  const prefix = line.slice(0, line.length - bare.length)
  return { fence: { prefix, close: CLOSE[open[1][0]] }, kind: 'fence', text: bare }
}

export { CLOSE, FENCE, QUOTE, fenceStep }
