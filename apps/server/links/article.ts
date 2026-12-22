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
}
interface Marks {
  strong?: boolean
  em?: boolean
  link?: boolean
}
// A run of inline content: Markdown text, or a picture line lifted out of it.
type Seg = string | { picture: string }

export function toArticle(html: string, pageUrl: string): Article | null {
  let root: DomNode | null | undefined
  try {
    const { document } = parseHTML(html)
    resolveLazyPictures(document)
    root = new Readability<DomNode>(document, { serializer: n => n as unknown as DomNode }).parse()?.content
  } catch {
    // An article is optional enrichment: a page Readability chokes on keeps its
    // title and description, as extractArticle in meta.ts has always done.
    return null
  }
  if (!root) return null
  const ctx: Ctx = { base: pageUrl, pictures: [], seen: new Map() }
  const markdown = cut(blocks(root, ctx).join('\n\n'))
  const text = plainText(markdown)
  if (text.replace(/\s+/g, ' ').trim().length < MIN_ARTICLE) return null
  // A cut drops the tail, and pictures are numbered in reading order, so the
  // ones still referenced are a prefix of the list.
  const used = Math.max(-1, ...[...markdown.matchAll(/\(kothai-picture:(\d+)\)/g)].map(m => Number(m[1])))
  return { markdown, text, pictures: ctx.pictures.slice(0, used + 1) }
}

// Markdown → the words a reader sees, for search. Link targets and picture
// references go; their words stay; escapes give back the literal characters.
export function plainText(markdown: string): string {
  let fenced = false
  const lines: string[] = []
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced
    else lines.push(fenced ? line : unmark(line.replace(/^(?:>\s?)*\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?/, '')))
  }
  return lines.join('\n')
}

function unmark(s: string): string {
  return s.replace(
    /\\([!-/:-@[-`{-~])|`([^`]*)`|!?\[((?:\\.|[^\]\\])*)\]\([^)\s]*\)|\*\*?/g,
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
    const best = largest(img.getAttribute('srcset') || img.getAttribute('data-srcset') || '')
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
  const out: string[] = []
  let run: Seg[] = []
  const flush = () => {
    out.push(...paragraphs(run))
    run = []
  }
  for (const child of node.childNodes) {
    const tag = child.tagName
    if (!tag || !BLOCK.has(tag)) {
      inline(child, ctx, run, {})
      continue
    }
    flush()
    if (/^H[1-6]$/.test(tag)) out.push(...lifted(inlineOf(child, ctx), t => `${'#'.repeat(Number(tag[1]))} ${t}`))
    else if (tag === 'UL' || tag === 'OL') out.push(...list(child, ctx))
    else if (tag === 'BLOCKQUOTE') out.push(...quote(child, ctx))
    else if (tag === 'PRE') out.push(...code(child.textContent || ''))
    else if (tag !== 'HR') out.push(...blocks(child, ctx))
  }
  flush()
  return out.filter(Boolean)
}

// Pictures are written on their own line, so a run is split around them.
function paragraphs(segs: Seg[]): string[] {
  const out: string[] = []
  let text = ''
  for (const s of segs) {
    if (typeof s === 'string') text += s
    else {
      out.push(tidy(text), s.picture)
      text = ''
    }
  }
  return [...out, tidy(text)].filter(Boolean)
}

// A heading, list item or quote holds no picture line; its pictures follow it.
function lifted(segs: Seg[], write: (text: string) => string): string[] {
  const text = tidy(segs.filter(s => typeof s === 'string').join('')).replace(/\n/g, ' ')
  const pictures = segs.flatMap(s => (typeof s === 'string' ? [] : [s.picture]))
  return [text ? write(text) : '', ...pictures].filter(Boolean)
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
  const body = text.replace(/\n+$/, '')
  if (!body.trim()) return []
  // A line that opens with a fence would close this one early; such a block is
  // kept as escaped text instead.
  if (/^\s*```/m.test(body)) return [tidy(escapeText(body))]
  return [`\`\`\`\n${body}\n\`\`\``]
}

function inlineOf(el: DomNode, ctx: Ctx, marks: Marks = {}): Seg[] {
  const segs: Seg[] = []
  for (const c of el.childNodes) inline(c, ctx, segs, marks)
  return segs
}

function inline(node: DomNode, ctx: Ctx, out: Seg[], marks: Marks) {
  if (node.nodeType === 3) {
    out.push(escapeText((node.textContent || '').replace(/\s+/g, ' ')))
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
    mark(inlineOf(node, ctx, { ...marks, strong: true }), out, t => wrap(t, '**'))
  else if ((tag === 'EM' || tag === 'I') && !marks.em)
    mark(inlineOf(node, ctx, { ...marks, em: true }), out, t => wrap(t, '*'))
  else if (tag === 'A' && !marks.link) {
    const href = absolute(node.getAttribute('href'), ctx.base)
    const segs = inlineOf(node, ctx, { ...marks, link: true })
    mark(segs, out, t => (href ? wrap(t, '[', `](${href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`) : t))
  } else {
    // A block inside a list item or a heading: keep its words apart.
    const gap = BLOCK.has(tag) ? ' ' : ''
    out.push(gap, ...inlineOf(node, ctx, marks), gap)
  }
}

// Writes a mark around its text; pictures inside it are carried out after it.
function mark(segs: Seg[], out: Seg[], write: (text: string) => string) {
  out.push(write(segs.filter(s => typeof s === 'string').join('')), ...segs.filter(s => typeof s !== 'string'))
}

// The surrounding spaces go outside the mark: "** warm**" is not bold.
function wrap(text: string, open: string, close = open): string {
  const [, before, body, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text.replace(/\n/g, ' ')) || []
  return body ? `${before}${open}${body}${close}${after}` : text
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
  return text.replace(/[\\`*_[\]()]/g, '\\$&')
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
