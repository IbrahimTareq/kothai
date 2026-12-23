// Highlights.tsx — the expanded view's sidebar section listing what the reader
// highlighted, above Tags. Each quote takes the stage to its words; one whose
// words are no longer in the saved copy (the page was fetched again and they
// went) is listed last and goes nowhere.
import type { ReactElement } from 'react'
import { useHighlights } from '../data/useHighlights'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'

type Highlight = NonNullable<UIItem['highlights']>[number]

/** The list as the server orders it: text order, unanchored last. */
export function Highlights({
  highlights,
  onJump,
}: {
  highlights: Highlight[]
  onJump: (h: Highlight) => void
}): ReactElement | null {
  if (!highlights.length) return null
  return (
    <section className="exp-sec">
      <h3 className="exp-sec-h eyebrow">
        Highlights <span className="meta">{highlights.length}</span>
      </h3>
      <div className="exp-hls">
        {highlights.map(h =>
          h.start === null ? (
            <div key={h.id} className="exp-hl">
              <span className="exp-hl-quote">{h.quote}</span>
              <span className="exp-hl-gone">No longer in the saved copy</span>
            </div>
          ) : (
            <Button key={h.id} tone="ghost" className="exp-hl" onClick={() => onJump(h)}>
              <span className="exp-hl-quote">{h.quote}</span>
            </Button>
          ),
        )}
      </div>
    </section>
  )
}

/** The section for the open item, mounted by Expanded.tsx. The stage is a
 * sibling it does not hold, and one expanded view is open at a time, so a jump
 * finds the saved text in the document. */
export function HighlightsSection({ id }: { id: string }): ReactElement | null {
  const jump = (h: Highlight) => {
    const text = document.querySelector('.exp-main .exp-article-body')
    if (text && h.start !== null) scrollToAt(text, h.start)
  }
  return <Highlights highlights={useHighlights(id)} onJump={jump} />
}

// The piece holding offset `at` of the stored text is the last one starting at
// or before it (Markdown.tsx and PdfText.tsx mark each with `data-at`). A
// citation lands the same way (Cited.tsx), but at once: the article's hero
// picture loads during a smooth scroll, and the browser keeps the words in
// place as it does only once the scroll is over, so the passage landed a
// picture's height below the middle, on the screen's bottom edge.
export function scrollToAt(root: Element, at: number, behavior: ScrollBehavior = 'smooth'): void {
  let found: Element | undefined
  for (const p of root.querySelectorAll('[data-at]')) {
    const from = Number(p.getAttribute('data-at'))
    if (from <= at && (!found || from >= Number(found.getAttribute('data-at')))) found = p
  }
  found?.scrollIntoView({ block: 'center', behavior })
}
