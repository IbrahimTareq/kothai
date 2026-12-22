// A saved page's article as Markdown, with its pictures listed.
//
// Readability finds the article; this walks what it kept and writes Markdown
// from an allowlist — paragraphs, headings, lists (one nested level),
// blockquotes, code, links, bold, italic, line breaks and pictures. Anything
// else leaves only its text. No HTML is ever stored or rendered, so page text
// is escaped: a paragraph reading "[x](javascript:alert(1))" must stay words,
// never become a link the web app draws.
//
// Pictures are not fetched here. Each is written as ![alt](kothai-picture:N),
// N indexing `pictures`, for the fetch job to download and rewrite.
import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { clip } from '../ai/prompts.ts'

export interface Picture {
  src: string // absolute http(s)
  alt: string
}

export interface Article {
  markdown: string
  text: string // the plain text, for MIN_ARTICLE and the replacement rule
  pictures: Picture[]
}

const MIN_ARTICLE = 200 // below this it's a paywall/cookie-wall stub, not content
// Not a length any article reaches; a ceiling against a page built to fill the disk.
const MAX_MARKDOWN = 500_000
const MAX_PICTURES = 30
// Deeper than this, an element gives only its text. 3,000 nested <span>s — a
// 40 KB page — overflowed the stack walking them, and failed the whole save.
const MAX_DEPTH = 100
const PICTURE_LINE = /^!\[.*\]\(kothai-picture:\d+\)$/

// linkedom's types lean on the DOM lib, which the server does not load; this
// is the part of a node the walk reads.
interface DomNode {
  nodeType: number
  tagName?: string
  textContent: string | null
  childNodes: Iterable<DomNode>
  getAttribute(name: string): string | null
}

interface DomElement extends DomNode {
  previousElementSibling: DomElement | null
  querySelectorAll(s: string): Iterable<DomElement>
  replaceWith(n: DomElement): void
  setAttribute(name: string, value: string): void
}

// Elements whose content is not text the reader sees.
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'SVG', 'SELECT', 'TEXTAREA'])
const BLOCK = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE DETAILS DIV DL DD DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY THEAD TFOOT TR TD TH UL'.split(
    ' ',
  ),
)
const LAZY_SRC = ['data-src', 'data-original', 'data-lazy-src']

interface Ctx {
  base: string
  pictures: Picture[]
  seen: Map<string, number>
  depth: number
}
interface Marks {
  strong?: boolean
  em?: boolean
  link?: boolean
}
// A run of inline content: Markdown text, a picture line lifted out of it, or
// bold/italic text not yet wrapped — kept apart so <em>a</em><em>b</em> can be
// written *ab* rather than *a**b*, which reads as bold.
type Seg = string | { picture: string } | { mark: string; text: string }

export function toArticle(html: string, pageUrl: string): Article | null {
  const ctx: Ctx = { base: pageUrl, pictures: [], seen: new Map(), depth: 0 }
  let markdown: string
  try {
    const { document } = parseHTML(html)
    resolveLazyPictures(document)
    const root = new Readability<DomNode>(document, { serializer: n => n as unknown as DomNode }).parse()?.content
    if (!root) return null
    markdown = cut(blocks(root, ctx).join('\n\n'))
  } catch {
    // An article is optional enrichment: a page Readability or the walk chokes
    // on keeps its title and description, as extractArticle in meta.ts has
    // always done.
    return null
  }
  const text = plainText(markdown)
  if (text.replace(/\s+/g, ' ').trim().length < MIN_ARTICLE) return null
  // A cut drops the tail, and pictures are numbered in reading order, so the
  // ones still referenced are a prefix of the list.
  let used = -1
  for (const m of markdown.matchAll(/\(kothai-picture:(\d+)\)/g)) used = Math.max(used, Number(m[1]))
  return { markdown, text, pictures: ctx.pictures.slice(0, used + 1) }
}

// Markdown → the words a reader sees, for search. Link targets and picture
// references go; their words stay; escapes give back the literal characters.
export function plainText(markdown: string): string {
  let fenced = false
  const lines: string[] = []
  for (const line of markdown.split('\n')) {
    const bare = line.replace(/^(?:>\s?)*/, '')
    if (bare.startsWith('```')) fenced = !fenced
    else lines.push(fenced ? bare : unmark(bare.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?/, '')))
  }
  return lines.join('\n')
}

function unmark(s: string): string {
  return s.replace(
    /\\([!-/:-@[-`{-~])|`([^`]*)`|!?\[((?:\\.|[^[\]\\])*)\]\([^)\s]*\)|\*\*?/g,
    (_, esc?: string, code?: string, label?: string) => esc ?? code ?? (label === undefined ? '' : unmark(label)),
  )
}

// Lazy-loading pages keep the real picture out of `src` until a script swaps
// it in, and that script never runs here — Readability would see placeholders.
function resolveLazyPictures(document: { querySelectorAll(s: string): Iterable<DomElement> }) {
  for (const ns of document.querySelectorAll('noscript')) {
    const imgs = [...ns.querySelectorAll('img')]
    if (imgs.length === 1 && ns.previousElementSibling?.tagName === 'IMG')
      ns.previousElementSibling.replaceWith(imgs[0])
  }
  for (const img of document.querySelectorAll('img')) {
    const lazy = LAZY_SRC.map(a => img.getAttribute(a)).find(Boolean)
    if (lazy) img.setAttribute('src', lazy)
    // data-srcset first, as data-src beats src: lazysizes puts a data: placeholder in srcset.
    const best = largest(img.getAttribute('data-srcset') || img.getAttribute('srcset') || '')
    if (best) img.setAttribute('src', best)
  }
}

// The candidate with the largest width descriptor, else the largest density.
// Split on comma-space: a CDN path can carry bare commas (w_400,h_300).
function largest(srcset: string): string | null {
  const found = srcset
    .split(/,\s+/)
    .map(c => /^(\S+)(?:\s+(\d+(?:\.\d+)?)([wx]))?$/.exec(c.trim()))
    .filter(m => m !== null)
    .map(m => ({ url: m[1], w: m[3] === 'w' ? Number(m[2]) : 0, x: m[3] === 'x' ? Number(m[2]) : 1 }))
  found.sort((a, b) => b.w - a.w || b.x - a.x)
  return found[0]?.url ?? null
}

function blocks(node: DomNode, ctx: Ctx): string[] {
  if (ctx.depth >= MAX_DEPTH) return paragraphs([textOf(node)])
  ctx.depth++
  const out: string[] = []
  let run: Seg[] = []
  const flush = () => {
    append(out, paragraphs(run))
    run = []
  }
  for (const child of node.childNodes) {
    const tag = child.tagName
    if (!tag || !BLOCK.has(tag)) {
      inline(child, ctx, run, {})
      continue
    }
    flush()
    if (/^H[1-6]$/.test(tag))
      append(
        out,
        lifted(inlineOf(child, ctx), t => `${'#'.repeat(Number(tag[1]))} ${t}`),
      )
    else if (tag === 'FIGCAPTION')
      append(
        out,
        lifted(inlineOf(child, ctx, { em: true }), t => wrap(t, '*')),
      )
    else if (tag === 'UL' || tag === 'OL') append(out, list(child, ctx))
    else if (tag === 'BLOCKQUOTE') append(out, quote(child, ctx))
    else if (tag === 'PRE') append(out, code(child.textContent || ''))
    else if (tag !== 'HR') append(out, blocks(child, ctx))
  }
  flush()
  ctx.depth--
  return out.filter(Boolean)
}

// push(...items) passes each item as an argument; 200,000 of them overflow the stack.
function append<T>(out: T[], items: T[]) {
  for (const item of items) out.push(item)
}

// Bold and italic written out, adjacent ones of a kind as one; pictures skipped.
function join(segs: Seg[]): string {
  let text = ''
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    if (typeof s === 'string') text += s
    else if ('mark' in s) {
      let body = s.text
      let next = segs[i + 1]
      while (typeof next === 'object' && 'mark' in next && next.mark === s.mark) {
        body += next.text
        next = segs[++i + 1]
      }
      text += wrap(body, s.mark)
    }
  }
  return text
}

function textOf(node: DomNode): string {
  return escapeText((node.textContent || '').replace(/\s+/g, ' '))
}

// Pictures are written on their own line, so a run is split around them.
function paragraphs(segs: Seg[]): string[] {
  const out: string[] = []
  let run: Seg[] = []
  for (const s of segs) {
    if (typeof s === 'object' && 'picture' in s) {
      out.push(tidy(join(run)), s.picture)
      run = []
    } else run.push(s)
  }
  out.push(tidy(join(run)))
  return out.filter(Boolean)
}

// A heading, list item or quote holds no picture line; its pictures follow it.
function lifted(segs: Seg[], write: (text: string) => string): string[] {
  const text = tidy(join(segs)).replace(/\n/g, ' ')
  return [text ? write(text) : '', ...pictures(segs)].filter(Boolean)
}

function list(el: DomNode, ctx: Ctx): string[] {
  const lines: string[] = []
  const pictures: string[] = []
  items(el, 0)
  return [lines.join('\n'), ...pictures]

  // Deeper nesting than one level is flattened into the first.
  function items(ul: DomNode, depth: number) {
    let n = Number(ul.getAttribute('start')) || 1
    for (const li of ul.childNodes) {
      if (li.tagName !== 'LI') continue
      const segs: Seg[] = []
      const nested: DomNode[] = []
      for (const c of li.childNodes) {
        if (c.tagName === 'UL' || c.tagName === 'OL') nested.push(c)
        else inline(c, ctx, segs, {})
      }
      const marker = ul.tagName === 'OL' ? `${n++}. ` : '- '
      for (const b of lifted(segs, t => `${'  '.repeat(depth)}${marker}${t}`))
        (PICTURE_LINE.test(b) ? pictures : lines).push(b)
      for (const sub of nested) items(sub, Math.min(depth + 1, 1))
    }
  }
}

function quote(el: DomNode, ctx: Ctx): string[] {
  const inner = blocks(el, ctx)
  const text = inner.filter(b => !PICTURE_LINE.test(b))
  const body = text
    .join('\n\n')
    .split('\n')
    .map(l => (l ? `> ${l}` : '>'))
    .join('\n')
  return [text.length ? body : '', ...inner.filter(b => PICTURE_LINE.test(b))]
}

function code(text: string): string[] {
  const body = text.trimEnd()
  if (!body.trim()) return []
  // A line that opens with a fence would close this one early; such a block is
  // kept as escaped text instead.
  if (/^\s*```/m.test(body)) return [tidy(escapeText(body))]
  return [`\`\`\`\n${body}\n\`\`\``]
}

function inlineOf(el: DomNode, ctx: Ctx, marks: Marks = {}): Seg[] {
  if (ctx.depth >= MAX_DEPTH) return [textOf(el)]
  ctx.depth++
  const segs: Seg[] = []
  for (const c of el.childNodes) inline(c, ctx, segs, marks)
  ctx.depth--
  return segs
}

function pictures(segs: Seg[]): string[] {
  const out: string[] = []
  for (const s of segs) if (typeof s === 'object' && 'picture' in s) out.push(s.picture)
  return out
}

function inline(node: DomNode, ctx: Ctx, out: Seg[], marks: Marks) {
  if (node.nodeType === 3) {
    out.push(textOf(node))
    return
  }
  const tag = node.tagName
  if (!tag || SKIP.has(tag)) return
  if (tag === 'BR') out.push('\n')
  else if (tag === 'IMG') {
    const p = picture(node, ctx)
    if (p) out.push({ picture: p })
  } else if (tag === 'CODE') {
    const text = (node.textContent || '').replace(/\s+/g, ' ')
    out.push(text.includes('`') || !text.trim() ? escapeText(text) : wrap(text, '`'))
  } else if ((tag === 'STRONG' || tag === 'B') && !marks.strong)
    lift(inlineOf(node, ctx, { ...marks, strong: true }), out, text => ({ mark: '**', text }))
  else if ((tag === 'EM' || tag === 'I') && !marks.em)
    lift(inlineOf(node, ctx, { ...marks, em: true }), out, text => ({ mark: '*', text }))
  else if (tag === 'A' && !marks.link) {
    const href = absolute(node.getAttribute('href'), ctx.base)
    const segs = inlineOf(node, ctx, { ...marks, link: true })
    lift(segs, out, t => (href ? wrap(t, '[', `](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`) : t))
  } else {
    // A block inside a list item or a heading: keep its words apart.
    const gap = BLOCK.has(tag) ? ' ' : ''
    out.push(gap)
    append(out, inlineOf(node, ctx, marks))
    out.push(gap)
  }
}

// Writes an element's text as one seg; pictures inside it are carried out after it.
function lift(segs: Seg[], out: Seg[], write: (text: string) => Seg) {
  out.push(write(join(segs)))
  for (const p of pictures(segs)) out.push({ picture: p })
}

// The surrounding spaces go outside the mark: "** warm**" is not bold. Not a
// regex: /^(\s*)([\s\S]*?)(\s*)$/ took 3.8 s on 80,000 spaces.
function wrap(text: string, open: string, close = open): string {
  const flat = text.replace(/\n/g, ' ')
  const body = flat.trim()
  if (!body) return text
  const start = flat.length - flat.trimStart().length
  return `${flat.slice(0, start)}${open}${body}${close}${flat.slice(start + body.length)}`
}

function picture(img: DomNode, ctx: Ctx): string | null {
  const src = absolute(img.getAttribute('src'), ctx.base)
  if (!src) return null
  let n = ctx.seen.get(src)
  if (n === undefined) {
    if (ctx.pictures.length >= MAX_PICTURES) return null
    n = ctx.pictures.length
    ctx.seen.set(src, n)
    ctx.pictures.push({ src, alt: (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim() })
  }
  return `![${escapeText(ctx.pictures[n].alt)}](kothai-picture:${n})`
}

function absolute(url: string | null, base: string): string | null {
  if (!url || !URL.canParse(url.trim(), base)) return null
  const u = new URL(url.trim(), base)
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
}

function escapeText(text: string): string {
  // `<` too, though nothing renders HTML: defence in depth.
  return text.replace(/[\\`*_[\]()<]/g, '\\$&')
}

// One block's text: spaces collapsed, blank lines gone, and a line that would
// open a heading, quote or list escaped.
function tidy(text: string): string {
  return text
    .split('\n')
    .map(l =>
      l
        .replace(/ +/g, ' ')
        .trim()
        .replace(/^[#>+-]/, '\\$&')
        .replace(/^(\d+)\./, '$1\\.'),
    )
    .filter(Boolean)
    .join('\n')
}

// Cut at the ceiling, then drop a picture line the cut left half-written.
function cut(markdown: string): string {
  if (markdown.length <= MAX_MARKDOWN) return markdown
  const lines = clip(markdown, MAX_MARKDOWN).split('\n')
  const last = lines.at(-1) || ''
  if (/^!(\[|$)/.test(last) && !PICTURE_LINE.test(last)) lines.pop()
  return lines.join('\n').trimEnd()
}
