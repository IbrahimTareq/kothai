// Cited.tsx — the passage an Ask citation opened, on the item it came from
// (spec decision 2). The item's own passages are looked up by the id the
// citation carries; one that has gone since (the page was fetched again, the
// note rewritten) opens the item at the top, as a plain link to it would.
//
// A passage of the saved text is marked where it is drawn and scrolled to: an
// article's or a file's, which carry offsets (`data-at`). Anything else — the
// card's words, the note, what a model saw in a picture, a reel's captions —
// is drawn nowhere on the stage, so the sidebar shows the words the answer
// read, marked the same way. A find's frame picture waits on extraction.
import { useEffect, useMemo } from 'react'
import type { ReactElement, RefObject } from 'react'
import { CITED, passageEnd, type Mark } from '@kothai/api/highlights'
import type { Passage } from '@kothai/api'
import { useFullItem } from '../views/ArticlePanel'
import type { UIItem } from '../types'
import { scrollToAt } from './Highlights'

function find(full: UIItem | undefined, id: number | null | undefined): { passage: Passage; mark: Mark | null } | null {
  const passage = id == null ? undefined : full?.indexed?.find(p => p.id === id)
  if (!full || !passage) return null
  const { text, textSource } = full
  const { at, kind } = passage
  const drawn = textSource === 'article' || textSource === 'file'
  if (!text || !drawn || at === null || (kind !== 'body' && kind !== 'highlight')) return { passage, mark: null }
  return { passage, mark: { id: CITED, start: at, end: passageEnd(text, textSource === 'article', at, passage.text) } }
}

/** The stage's half: the reader's marks with the cited passage's ahead of
 * them, so it shows where the two meet; and the passage scrolled to once its
 * text is drawn. */
export function useCitedMarks(
  full: UIItem | undefined,
  passage: number | null | undefined,
  hl: { marks: Mark[]; body: RefObject<HTMLDivElement | null> },
): Mark[] {
  const mark = useMemo(() => find(full, passage)?.mark ?? null, [full, passage])
  useEffect(() => {
    if (mark && hl.body.current) scrollToAt(hl.body.current, mark.start, 'instant')
  }, [mark, hl.body])
  return useMemo(() => (mark ? [mark, ...hl.marks] : hl.marks), [mark, hl.marks])
}

/** The sidebar's half, for a passage the stage does not draw. `inText`: the
 * stage draws the saved text (the article and PDF stages). */
export function CitedPassage({
  item,
  passage,
  inText,
}: {
  item: UIItem
  passage: number
  inText: boolean
}): ReactElement | null {
  const found = find(useFullItem(item)?.item, passage)
  if (!found || (inText && found.mark)) return null
  return (
    <section className="exp-sec">
      <h3 className="exp-sec-h eyebrow">Cited</h3>
      <p className="exp-cited">
        <mark className="cite-mark">{found.passage.text}</mark>
      </p>
    </section>
  )
}
