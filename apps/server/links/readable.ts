// A page's article as Readability finds it, as a DOM node for article.ts to walk.
//
// What happens before Readability lives here: the page is measured first, and
// its lazy pictures are put where Readability will see them.
import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'

// Readability is super-linear in nesting and runs synchronously: a 3,000-level
// list (30 KB) held the server for over 150 s, and 600 levels for 4.7 s. A page
// past any limit is no article — it keeps its title and description. Nodes of
// every kind count, text and comments too: a list can be made of those alone.
const MAX_NESTING = 200
const MAX_ELEMENTS = 60_000
const MAX_NODES = 100_000
const LAZY_SRC = ['data-src', 'data-original', 'data-lazy-src']

// linkedom's types lean on the DOM lib, which the server does not load; this
// is the part of a node the walk reads.
export interface DomNode {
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

// Null when the page is too deep or too big to hand Readability, or has no article.
export function readable(html: string): DomNode | null {
  const { document } = parseHTML(html)
  if (tooTangled(document)) return null
  resolveLazyPictures(document)
  return new Readability<DomNode>(document, { serializer: n => n as unknown as DomNode }).parse()?.content ?? null
}

// Counted with a stack, not recursion: the page being measured is the one
// that may be too deep to recurse through. It starts at the document, not
// documentElement: linkedom makes that the first element, so a <meta> before
// <html> left the measure counting one element and the 600-level list after it
// took Readability 4.5 s.
function tooTangled(document: DomNode): boolean {
  const stack: [DomNode, number][] = [[document, 0]]
  let nodes = 0
  let elements = 0
  for (let next = stack.pop(); next; next = stack.pop()) {
    const [node, depth] = next
    if (++nodes > MAX_NODES) return true
    if (node.nodeType === 1 && (depth > MAX_NESTING || ++elements > MAX_ELEMENTS)) return true
    for (const child of node.childNodes) stack.push([child, depth + 1])
  }
  return false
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
