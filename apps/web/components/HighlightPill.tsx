// HighlightPill.tsx — making and removing a highlight on the reading stage.
// Selecting words in the saved text shows a small outlined "Highlight" pill
// above them; clicking a drawn highlight shows the same pill with "Remove".
// Only the saved text is highlightable: a selection that reaches into the
// headline, the lede or the key points gives no range (util/selection.ts), so
// no pill.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactElement, RefObject } from 'react'
import { highlightWords, type Mark } from '@kothai/api/highlights'
import { isMarkdown } from '@kothai/api/markdown'
import { API, apiError } from '../data/api'
import { isShown, showHighlights, useHighlights } from '../data/useHighlights'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'
import { Popover } from '../ui/Popover'
import { rangeFrom } from '../util/selection'

// Where the pill hangs, in the saved text's own box (.exp-article-body is
// positioned), so it scrolls with the words rather than staying on screen.
type Box = Pick<CSSProperties, 'left' | 'top' | 'width' | 'height'>
type Pill = { at: Box; problem?: string } & ({ range: { start: number; end: number } } | { id: string })

const SAYS = {
  bad_range: 'Those words can’t be highlighted.',
  not_readable: 'This copy can’t be highlighted.',
  too_many_highlights: 'That is as many highlights as one save can hold.',
}

function box(r: DOMRect, root: Element): Box {
  const o = root.getBoundingClientRect()
  return { left: r.left - o.left, top: r.top - o.top, width: r.width, height: r.height }
}

// What the sidebar lists. An article's quote is stored as Markdown: as it is,
// "(see below)" was listed as "\(see below\)" and a link with its address.
// Its words are read from the whole article (highlights.ts): a quote is a raw
// slice, and half a link still listed its address once the quote was parsed.
function listed(item: UIItem | undefined): NonNullable<UIItem['highlights']> {
  const list = item?.highlights ?? []
  if (!isMarkdown(item?.textSource)) return list
  const words = highlightWords(item?.text ?? '')
  return list.map(h => ({ ...h, quote: words(h) }))
}

/** The stage's half of highlighting: the marks to draw, the ref and click
 * handler for the saved text's box, and the pill to put inside it. */
export function useHighlighting(
  id: string,
  full: UIItem | undefined,
): {
  marks: Mark[]
  body: RefObject<HTMLDivElement | null>
  onClick: (e: MouseEvent) => void
  pill: ReactElement | null
} {
  const highlights = useHighlights(id)
  const body = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<Pill | null>(null)

  // Empty until `full` arrives, so the slot names the item on screen from the
  // moment of a swipe: `pick` drops an answer by that.
  useEffect(() => showHighlights(id, listed(full)), [id, full])
  useEffect(() => setPill(null), [id])

  const marks = useMemo(
    () =>
      highlights.flatMap(h => (h.start === null || h.end === null ? [] : [{ id: h.id, start: h.start, end: h.end }])),
    [highlights],
  )

  // Read on selectionchange, which is all a phone's native selection fires, but
  // not while a mouse button is held: the pill would chase the drag. The
  // mouseup that ends the drag reads it once.
  useEffect(() => {
    let held = false
    const read = () => {
      const root = body.current
      const sel = document.getSelection()
      // Nothing selected leaves a Remove pill alone: the click that opened it
      // collapsed the selection first.
      if (!root || !sel?.anchorNode || !sel.focusNode || sel.isCollapsed)
        return setPill(p => (p && 'range' in p ? null : p))
      const range = rangeFrom(root, sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset)
      setPill(range && { range, at: box(sel.getRangeAt(0).getBoundingClientRect(), root) })
    }
    const down = () => {
      held = true
    }
    const up = () => {
      held = false
      read()
    }
    const change = () => held || read()
    document.addEventListener('mousedown', down)
    document.addEventListener('mouseup', up)
    document.addEventListener('selectionchange', change)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('mouseup', up)
      document.removeEventListener('selectionchange', change)
    }
  }, [])

  const onClick = (e: MouseEvent) => {
    const mark = (e.target as Element).closest('mark.hl')
    const root = body.current
    if (!mark || !root || !document.getSelection()?.isCollapsed) return
    setPill({ id: mark.getAttribute('data-id') ?? '', at: box(mark.getBoundingClientRect(), root) })
  }

  const pick = async (p: Pill) => {
    try {
      const fresh = await ('range' in p ? API.addHighlight(id, p.range) : API.removeHighlight(id, p.id))
      // Shown after a swipe, it blanked the next item's marks and list until
      // that item was opened again.
      if (!isShown(id)) return
      showHighlights(id, listed(fresh))
      setPill(null)
      document.getSelection()?.removeAllRanges()
    } catch (e) {
      if (!isShown(id)) return
      setPill({ ...p, problem: apiError(e, 'Couldn’t save that. Try again.', SAYS) })
    }
  }

  return {
    marks,
    body,
    onClick,
    pill: pill && <HighlightPill pill={pill} onPick={() => pick(pill)} onClose={() => setPill(null)} />,
  }
}

function HighlightPill({ pill, onPick, onClose }: { pill: Pill; onPick: () => void; onClose: () => void }) {
  return (
    <Popover
      label={'range' in pill ? 'Highlight' : 'Remove'}
      side="top"
      open
      onOpenChange={open => open || onClose()}
      anchor={<span className="hl-anchor" style={pill.at} />}
    >
      <div className="hl-pill">
        {pill.problem ? (
          <p className="hl-pill-problem">{pill.problem}</p>
        ) : (
          // Pressing a button would clear the selection it is about before
          // its click arrived, and the pill with it.
          <Button size="xs" tone="ghost" onMouseDown={e => e.preventDefault()} onClick={onPick}>
            {'range' in pill ? 'Highlight' : 'Remove'}
          </Button>
        )}
      </div>
    </Popover>
  )
}
