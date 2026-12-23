// Where a selection on the reading stage is in the stored text. The saved text
// draws every piece it can place as an element with `data-at`, its first
// character's offset in `contents.text` (Markdown.tsx, PdfText.tsx), so a
// selection becomes the offsets a highlight is kept as. Some words have no one
// offset — a link whose words are escaped, code inside a quote, a PDF's page
// marker — and a selection ending in them ends at the nearest words that do.

// One end of a selection: its offset if a highlight starts here, and if one
// ends here. The same inside a placed piece; either side of the gap otherwise.
interface End {
  start: number | null
  end: number | null
}

const placed = (el: Element) => Number(el.getAttribute('data-at'))

function end(root: Element, node: Node, offset: number): End | null {
  if (!root.contains(node)) return null
  const text = node.nodeType === 3
  const piece = (text ? node.parentElement : (node as Element))?.closest('[data-at]')
  if (piece && root.contains(piece)) {
    // A piece holds one text node, so an offset into it is an offset into the
    // piece; an element end inside it is before or after all of it.
    const n = text ? offset : offset ? (piece.textContent ?? '').length : 0
    return { start: placed(piece) + n, end: placed(piece) + n }
  }
  // In the gap between pieces: the nearest on either side, in document order.
  // Walked rather than asked of compareDocumentPosition, which linkedom (the
  // tests' DOM) gets wrong for text nodes and for nodes at different depths.
  const order: Node[] = []
  const walk = (n: Node) => {
    order.push(n)
    for (const c of n.childNodes) walk(c)
  }
  walk(root)
  let last = node
  while (last.lastChild) last = last.lastChild
  const ref = !text && node.childNodes[offset]
  // Everything from `cut` on comes after this end.
  const cut = ref ? order.indexOf(ref) : order.indexOf(last) + 1
  const isPiece = (n: Node | undefined): n is Element => n?.nodeType === 1 && (n as Element).hasAttribute('data-at')
  const next = order.slice(cut).find(isPiece)
  const prev = order.slice(0, cut).reverse().find(isPiece)
  return {
    start: next ? placed(next) : null,
    end: prev ? placed(prev) + (prev.textContent ?? '').length : null,
  }
}

/** The stored range a selection covers, or null when either end is outside
 * `root` (the saved text) or it covers nothing that can be kept. */
export function rangeFrom(
  root: Element,
  anchor: Node,
  anchorOffset: number,
  focus: Node,
  focusOffset: number,
): { start: number; end: number } | null {
  const a = end(root, anchor, anchorOffset)
  const f = end(root, focus, focusOffset)
  if (!a || !f) return null
  // A drag from right to left puts the anchor last.
  const [first, last] = (a.start ?? Infinity) <= (f.start ?? Infinity) ? [a, f] : [f, a]
  if (first.start === null || last.end === null || last.end <= first.start) return null
  return { start: first.start, end: last.end }
}
