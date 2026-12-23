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
//
// A highlight is stored as offsets into the stored Markdown, so each span
// carries `at`, where its first character is in the source, and keeps
// source.slice(at, at + text.length) === text. That is why an escape ends the
// span before it: the backslash is in the source but not in the text.

export type Inline =
  | { kind: 'text'; text: string; at: number }
  | { kind: 'strong'; spans: Inline[] } // text, code and links: a mark holds no other mark
  | { kind: 'em'; spans: Inline[] }
  | { kind: 'code'; text: string; at: number }
  // No `at` when the words are not the source as written ("[a \[1\]](…)", a
  // footnote, or "[**b** c](…)"): no one offset is true of them.
  | { kind: 'link'; text: string; href: string; at?: number }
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
  // No `at` inside a quote: each line lost its ">", so the code is no one slice.
  | { kind: 'pre'; text: string; lang: string; at?: number }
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

/** Split one line into its inline spans. Never returns a `br`. `base` is the
 * line's offset in the whole source, which every `at` counts from. */
export function parseInline(src: string, base = 0): Inline[] {
  const out: Inline[] = []
  let text = ''
  let at = 0
  // Only ever the next characters of the source: anything else ends the span.
  const add = (s: string, from: number) => {
    if (!text) at = base + from
    text += s
  }
  const end = () => {
    if (text) out.push({ kind: 'text', text, at })
    text = ''
  }
  const push = (span: Inline) => {
    end()
    out.push(span)
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && PUNCT.test(src[i + 1] || '')) {
      end()
      add(src[i + 1], i + 1)
      i += 2
      continue
    }
    if (c === '`') {
      const close = src.indexOf('`', i + 1)
      if (close > i + 1) {
        push({ kind: 'code', text: src.slice(i + 1, close), at: base + i + 1 })
        i = close + 1
        continue
      }
    }
    if (c === '*') {
      const em = emphasis(src, i, base)
      if (em.span) push(em.span)
      else add(src.slice(i, em.end), i)
      i = em.end
      continue
    }
    // A picture inside a sentence is not drawn, and is not a link either: its
    // words stay, without the "!" that read as part of them ("x !p y").
    const picture = c === '!' && src[i + 1] === '['
    if (c === '[' || picture) {
      const link = bracket(src, picture ? i + 1 : i)
      if (link) {
        if (picture) i++
        const inner = parseInline(link.text, base + i + 1)
        if (!picture && WEB.test(link.url) && URL.canParse(link.url)) {
          const words = plain(inner)
          push({ kind: 'link', text: words, href: link.url, ...(words === link.text && { at: base + i + 1 }) })
        } else {
          // A picture, or a javascript: or relative link, keeps only its words,
          // each where it was.
          end()
          for (const span of asText(inner)) out.push(span)
        }
        i = link.end
        continue
      }
    }
    add(c, i)
    i++
  }
  end()
  return out
}

// A run of asterisks opens a mark only if a matching run closes it on the same
// line around words that neither start nor end with a space — that is what
// keeps arithmetic ("2 * 3 * 4") and stray asterisks from turning into <em>.
// `**` and `***` are bold, so bold isn't read as two italics. A run that opens
// nothing is passed over whole: stepping one asterisk at a time recounted the
// run from every position. A link is stepped over whole too, so an asterisk in
// its url ("https://x.y/*z") never closes the mark around it.
function emphasis(src: string, i: number, base: number): { span?: Inline; end: number } {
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
  return { span: { kind: marks > 1 ? 'strong' : 'em', spans: parseInline(body, base + open) }, end: j + marks }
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

// The same words as text spans that keep their places. A link's words hold no
// link ("[" ends them) and no br (they are one line), so each is text or code.
function asText(spans: Inline[]): Inline[] {
  return spans.flatMap(s =>
    'spans' in s ? asText(s.spans) : s.kind === 'text' || s.kind === 'code' ? [{ ...s, kind: 'text' as const }] : [],
  )
}

// A line, and where it starts in the source.
interface Line {
  text: string
  at: number
}

/** Parse Markdown into renderable blocks. Unknown syntax stays literal. */
export function parseMarkdown(src: string): Block[] {
  // Split where the lines break, not after rewriting "\r\n" to "\n": that
  // would move every offset after the first one.
  const text = src || ''
  const lines: Line[] = []
  let at = 0
  for (const m of text.matchAll(/\r\n?|\n/g)) {
    lines.push({ text: text.slice(at, m.index), at })
    at = m.index + m[0].length
  }
  lines.push({ text: text.slice(at), at })
  return blocks(lines, 0)
}

function blocks(lines: Line[], depth: number): Block[] {
  const out: Block[] = []
  let para: Line[] = []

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
      for (const span of parseInline(line.text, line.at)) spans.push(span)
    })
    out.push({ kind: 'p', spans })
    para = []
  }

  for (let i = 0; i < lines.length; i++) {
    const { text: line, at } = lines[i]

    // A fence's info string never holds its own marker, so a "~~~ scene
    // break ~~~" saved before the server escaped it is not one.
    const fence = FENCE.exec(line)
    if (fence && !fence[2].includes(fence[1][0])) {
      flush()
      const body: string[] = []
      const from = lines[i + 1]?.at ?? at + line.length
      i++
      // ~~~ does not close ```, nor the reverse: the converter fences code
      // that holds the other marker.
      while (i < lines.length && !CLOSE[fence[1][0]].test(lines[i].text)) body.push(lines[i++].text)
      const pre = { kind: 'pre' as const, text: body.join('\n'), lang: fence[2].trim() }
      out.push(depth ? pre : { ...pre, at: from })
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
      const inner: Line[] = []
      for (; i < lines.length; i++) {
        const mark = QUOTE.exec(lines[i].text)
        if (!mark) break
        inner.push({ text: lines[i].text.slice(mark[0].length), at: lines[i].at + mark[0].length })
      }
      i--
      out.push({ kind: 'quote', blocks: blocks(inner, depth + 1) })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      // "\s+" took every space before the words, so only the end needs trimming.
      const title = heading[2].trimEnd()
      out.push({ kind: 'h', level: heading[1].length, spans: parseInline(title, at + line.length - heading[2].length) })
      continue
    }

    // The trailing space in the marker is what separates "- item" from a line
    // that merely opens with **bold**.
    const bullet = BULLET.exec(line)
    if (bullet) {
      flush()
      addItem(out, 'ul', bullet[1].length, parseInline(bullet[2], at + line.length - bullet[2].length), 1)
      continue
    }

    const numbered = NUMBER.exec(line)
    if (numbered) {
      flush()
      const spans = parseInline(numbered[3], at + line.length - numbered[3].length)
      addItem(out, 'ol', numbered[1].length, spans, parseInt(numbered[2], 10))
      continue
    }

    const picture = image(line.trim())
    if (picture !== undefined) {
      flush()
      if (picture) out.push(picture)
      continue
    }

    para.push(lines[i])
  }
  flush()
  return out
}

/** Markdown → the words a reader sees, for search: link targets and picture
 * references go, their words stay, escapes give back the literal characters. */
// It lived in the server (apps/server/links/article.ts) with rules of its own,
// and search read "~~~" code as Markdown and dropped the asterisks of
// "2 * 3 * 4". Each line is read here by the parse's own rules now, and
// test/server/links/plain-text.test.ts holds the two together. Its own inline
// pass once reread the rest of a line for each unclosed `[a](` (13 s for one
// stored page); test/server/links/article.test.ts still times that page.
export function plainText(markdown: string): string {
  // The quote prefix an open fence sits under and its closing rule, or null
  // outside a fence. Inside one, a line is code: only that prefix comes off,
  // never a `>` of its own.
  let fence: { prefix: string; close: RegExp } | null = null
  const lines: string[] = []
  for (const line of markdown.split('\n')) {
    // A quote ends at its first line without a ">", and code opened in it too.
    if (fence?.prefix && !QUOTE.test(line)) fence = null
    if (fence !== null) {
      const { prefix, close } = fence
      const code = line.startsWith(prefix) ? line.slice(prefix.length) : line === prefix.trimEnd() ? '' : line
      if (close.test(code)) fence = null
      else lines.push(code)
      continue
    }
    const bare = line.replace(/^(?:>\s?)*/, '')
    const open = FENCE.exec(bare)
    const picture = pictureOf(bare.trim())
    if (open && !open[2].includes(open[1][0]))
      fence = { prefix: line.slice(0, line.length - bare.length), close: CLOSE[open[1][0]] }
    else if (RULE.test(bare)) lines.push('')
    // Only a picture the reader draws keeps its words, and one toArticle has yet
    // to fetch: its text decides whether the page is an article at all.
    else if (picture) lines.push(STORED.test(picture.src) || PENDING.test(picture.src) ? picture.alt : '')
    else lines.push(plain(parseInline(bare.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d{1,9}[.)]\s+)?/, ''))))
  }
  return lines.join('\n')
}

// What toArticle (apps/server/links/article.ts) writes for a picture before
// the fetch job stores it, or drops its line.
const PENDING = /^kothai-picture:\d+$/

// A picture is a line of its own, "![alt](src)". Undefined when the line is not one.
function pictureOf(line: string): { alt: string; src: string } | undefined {
  const m = line.startsWith('![') ? bracket(line, 1) : null
  if (!m || m.end !== line.length) return undefined
  return { alt: plain(parseInline(m.text)), src: m.url }
}

// Undefined when the line is not a picture; null when it is, but its src is
// not a stored file.
function image(line: string): Block | null | undefined {
  const picture = pictureOf(line)
  if (!picture) return undefined
  return STORED.test(picture.src) ? { kind: 'img', ...picture } : null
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
