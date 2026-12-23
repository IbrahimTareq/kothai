// markdown.ts — the small subset of Markdown that Kothai reads: what an answer
// model emits, what a person types in a note, and what the server writes when
// it saves an article (apps/server/links/article.ts).
//
// Answers used to be dropped into the DOM as one raw string, so a model that
// replied with a bullet list, a **bold** phrase or two paragraphs showed its
// own syntax instead of the formatting it meant. This parses just enough —
// paragraphs, headings, lists (one nested level), quotes, pictures, fenced
// code, links and the three inline marks — and leaves anything it doesn't
// recognise as literal text, so no part of an answer can be swallowed by a
// rule the model didn't intend.
//
// A saved article is a stranger's page, read in the browser, so every scan
// here stops at the next character that could start another: nothing rescans
// from each position. The server's converter shipped three patterns that did
// (ed0f3c6 is one), and test/client/markdown.test.ts times a hostile article.
//
// Rendering lives in each app (apps/web/components/Markdown.tsx and
// apps/mobile/src/ui/Markdown.tsx): the parse is kept pure (and free
// of React) so Ask's [n] citation linkifier can run over the text spans.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; spans: Inline[] } // text, code and links: a mark holds no other mark
  | { kind: 'em'; spans: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'br' }

export type List = { kind: 'ul'; items: ListItem[] } | { kind: 'ol'; items: ListItem[]; start: number }
export interface ListItem {
  spans: Inline[]
  sub?: List
}

export type Block =
  | { kind: 'p'; spans: Inline[] }
  | { kind: 'h'; level: number; spans: Inline[] }
  | List
  | { kind: 'pre'; text: string; lang: string }
  | { kind: 'img'; alt: string; src: string }
  | { kind: 'quote'; blocks: Block[] }

const FENCE = /^\s*(```|~~~)(.*)$/
// Only a bare run of the opening marker closes a fence: "```js" inside one is code.
const CLOSE: Record<string, RegExp> = { '`': /^\s*`{3,}\s*$/, '~': /^\s*~{3,}\s*$/ }
const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^(\s*)[-*+]\s+(.*)$/
const NUMBER = /^(\s*)(\d{1,9})[.)]\s+(.*)$/
const QUOTE = /^ {0,3}> ?/
// A horizontal rule carries no information in an answer, and rendering it
// literally ("---") reads as a bug. Recognised only so it can be dropped.
const RULE = /^\s*([-*_])\1{2,}\s*$/
// What a backslash can escape: ASCII punctuation, as in CommonMark. The
// converter escapes page text this way, so "\[x\](javascript:…)" stays words.
const PUNCT = /^[!-/:-@[-`{-~]$/
// A picture the server stored. Anything else — a remote address that would
// tell its site the article was opened, a data: URL — is dropped.
const STORED = /^\/api\/v1\/files\/[\w-]+$/
const WEB = /^https?:\/\//i
// Deeper than this, a quote's ">" stays text. Each level is a call: uncapped,
// a line of 5,000 "> " overflowed the stack and blanked the article's stage,
// and every level re-reads its lines, so depth also multiplies the cost.
const MAX_QUOTE = 8

/** Split one line into its inline spans. Never returns a `br`. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let text = ''
  const push = (span: Inline) => {
    if (text) out.push({ kind: 'text', text })
    text = ''
    out.push(span)
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && PUNCT.test(src[i + 1] || '')) {
      text += src[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) {
        push({ kind: 'code', text: src.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (c === '*') {
      const em = emphasis(src, i)
      if (em.span) push(em.span)
      else text += src.slice(i, em.end)
      i = em.end
      continue
    }
    if (c === '[') {
      const link = bracket(src, i)
      if (link) {
        const words = plain(parseInline(link.text))
        if (WEB.test(link.url) && URL.canParse(link.url)) push({ kind: 'link', text: words, href: link.url })
        else text += words // a javascript: or relative link keeps only its words
        i = link.end
        continue
      }
    }
    text += c
    i++
  }
  if (text) out.push({ kind: 'text', text })
  return out
}

// A run of asterisks opens a mark only if a matching run closes it on the same
// line around words that neither start nor end with a space — that is what
// keeps arithmetic ("2 * 3 * 4") and stray asterisks from turning into <em>.
// `**` and `***` are bold, so bold isn't read as two italics. A run that opens
// nothing is passed over whole: stepping one asterisk at a time recounted the
// run from every position. A link is stepped over whole too, so an asterisk in
// its url ("https://x.y/*z") never closes the mark around it.
function emphasis(src: string, i: number): { span?: Inline; end: number } {
  let open = i
  while (src[open] === '*') open++
  const run = open - i
  let j = open
  while (j < src.length && src[j] !== '*' && src[j] !== '\n')
    j = (src[j] === '[' && bracket(src, j)?.end) || j + (src[j] === '\\' ? 2 : 1)
  const body = src.slice(open, j)
  if (src[j] !== '*' || !body.trim() || body !== body.trim()) return { end: open }
  let close = 1
  while (close < 3 && src[j + close] === '*') close++
  const marks = Math.min(run, close, 3)
  // Asterisks the closing run doesn't match stay text, and the mark opens after them.
  if (run > marks) return { end: i + run - marks }
  return { span: { kind: marks > 1 ? 'strong' : 'em', spans: parseInline(body) }, end: j + marks }
}

// "[words](url)" from the "[" at i: the words run to the first unescaped "]"
// and may hold no "[", the url to the ")" and holds no "(" or space — the
// converter writes a url's parentheses as %28 and %29. Null when it isn't one.
function bracket(src: string, i: number): { text: string; url: string; end: number } | null {
  let j = i + 1
  while (j < src.length && src[j] !== ']') {
    if (src[j] === '[' || src[j] === '\n') return null
    j += src[j] === '\\' ? 2 : 1
  }
  if (src[j] !== ']' || src[j + 1] !== '(') return null
  let k = j + 2
  while (k < src.length && src[k] !== ')') {
    if (src[k] === '(' || /\s/.test(src[k])) return null
    k++
  }
  if (src[k] !== ')') return null
  return { text: src.slice(i + 1, j), url: src.slice(j + 2, k), end: k + 1 }
}

// A mark or a link holds words only: what was marked up inside it keeps its text.
function plain(spans: Inline[]): string {
  return spans.map(s => (s.kind === 'br' ? ' ' : 'spans' in s ? plain(s.spans) : s.text)).join('')
}

/** Parse Markdown into renderable blocks. Unknown syntax stays literal. */
export function parseMarkdown(src: string): Block[] {
  return blocks((src || '').replace(/\r\n?/g, '\n').split('\n'), 0)
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = []
  let para: string[] = []

  // A run of plain lines is one paragraph. A single newline inside it becomes a
  // hard break rather than a space: models don't hard-wrap at a column, so a
  // lone newline is nearly always a break the model meant.
  const flush = () => {
    if (!para.length) return
    // One at a time, not push(...spans): a line of 160,000 code spans
    // overflowed the stack as spread arguments.
    const spans: Inline[] = []
    para.forEach((line, i) => {
      if (i) spans.push({ kind: 'br' })
      for (const span of parseInline(line)) spans.push(span)
    })
    out.push({ kind: 'p', spans })
    para = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // A fence's info string never holds its own marker, so a "~~~ scene
    // break ~~~" saved before the server escaped it is not one.
    const fence = FENCE.exec(line)
    if (fence && !fence[2].includes(fence[1][0])) {
      flush()
      const body: string[] = []
      i++
      // ~~~ does not close ```, nor the reverse: the converter fences code
      // that holds the other marker.
      while (i < lines.length && !CLOSE[fence[1][0]].test(lines[i])) body.push(lines[i++])
      out.push({ kind: 'pre', text: body.join('\n'), lang: fence[2].trim() })
      continue // i sits on the closing fence (or past the end); the loop steps over it
    }

    if (!line.trim()) {
      flush()
      continue
    }
    if (RULE.test(line)) {
      flush()
      continue
    }

    if (depth < MAX_QUOTE && QUOTE.test(line)) {
      flush()
      const inner: string[] = []
      for (; i < lines.length && QUOTE.test(lines[i]); i++) inner.push(lines[i].replace(QUOTE, ''))
      i--
      out.push({ kind: 'quote', blocks: blocks(inner, depth + 1) })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      out.push({ kind: 'h', level: heading[1].length, spans: parseInline(heading[2].trim()) })
      continue
    }

    // The trailing space in the marker is what separates "- item" from a line
    // that merely opens with **bold**.
    const bullet = BULLET.exec(line)
    if (bullet) {
      flush()
      addItem(out, 'ul', bullet[1].length, parseInline(bullet[2]), 1)
      continue
    }

    const numbered = NUMBER.exec(line)
    if (numbered) {
      flush()
      addItem(out, 'ol', numbered[1].length, parseInline(numbered[3]), parseInt(numbered[2], 10))
      continue
    }

    const picture = image(line.trim())
    if (picture !== undefined) {
      flush()
      if (picture) out.push(picture)
      continue
    }

    para.push(line)
  }
  flush()
  return out
}

// A picture is a line of its own, "![alt](src)". Undefined when the line is
// not one; null when it is, but its src is not a stored file.
function image(line: string): Block | null | undefined {
  const m = line.startsWith('![') ? bracket(line, 1) : null
  if (!m || m.end !== line.length) return undefined
  return STORED.test(m.url) ? { kind: 'img', alt: plain(parseInline(m.text)), src: m.url } : null
}

// Consecutive list lines join the list already in progress. A line indented
// two spaces or more is a sub-item of the last item; nesting deeper than that
// is flattened into it, which loses the hierarchy but never loses the text.
function addItem(out: Block[], kind: 'ul' | 'ol', indent: number, spans: Inline[], start: number) {
  const open = out[out.length - 1]
  if (indent >= 2 && open && (open.kind === 'ul' || open.kind === 'ol')) {
    const last = open.items[open.items.length - 1]
    if (last.sub) last.sub.items.push({ spans })
    else last.sub = list(kind, spans, start)
    return
  }
  if (open && open.kind === kind) open.items.push({ spans })
  else out.push(list(kind, spans, start))
}

function list(kind: 'ul' | 'ol', spans: Inline[], start: number): List {
  return kind === 'ul' ? { kind, items: [{ spans }] } : { kind, items: [{ spans }], start }
}
