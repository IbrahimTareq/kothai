// Cited.tsx — the passage an Ask citation opened, on the item it came from
// (spec decision 2). The item's own passages, asked for with it, are looked up
// by the id the citation carries, and must still hold the words the answer was
// given (spec §5): ids come back (Citation, in types.ts), and matched on the id
// alone an old citation opened another passage marked "Cited". One that has
// gone or changed opens the item at the top, as a plain link to it would.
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
import type { Citation, UIItem } from '../types'
import { scrollToAt } from './Highlights'

function find(
  full: UIItem | undefined,
  cited: Citation | null | undefined,
): { passage: Passage; mark: Mark | null } | null {
  // A cold link (a refresh, an MCP link) has no words to check, so it trusts
  // the id, and can open the wrong passage if that id was given again since.
  // A start of the words is enough: the passage that only partly fit the
  // answer's room was given cut short (clip in find/ask.ts keeps the start, as
  // it is, no marker added), and compared whole its citation opened the top.
  const passage = full?.indexed?.find(p => p.id === cited?.id && (cited.text === null || p.text.startsWith(cited.text)))
  if (!full || !passage) return null
  const { text, textSource } = full
  const { at, kind } = passage
  const drawn = textSource === 'article' || textSource === 'file'
  if (!text || !drawn || at === null || (kind !== 'body' && kind !== 'highlight')) return { passage, mark: null }
  const article = textSource === 'article'
  const start = article ? startOf(text, at, passage.text) : at
  return { passage, mark: { id: CITED, start, end: passageEnd(text, article, start, passage.text) } }
}

// An article block longer than one piece is cut, and every cut is given the
// block's start (understand/passages.ts): citing its third cut marked the
// first one's words. So the cut's opening words are looked for from there,
// within the block, and failing that it opens the block.
function startOf(markdown: string, at: number, words: string): number {
  const end = markdown.indexOf('\n\n', at)
  const block = markdown.slice(at, end < 0 ? markdown.length : end)
  const opening = words.split(/\s+/).filter(Boolean).slice(0, 6)
  const found = new RegExp(opening.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')).exec(block)
  return found ? at + found.index : at
}

/** The stage's half: the cited passage's mark after the reader's own, so
 * theirs win where the two meet and can still be removed; and the passage
 * scrolled to once its text is drawn. */
export function useCitedMarks(
  full: UIItem | undefined,
  passage: Citation | null | undefined,
  hl: { marks: Mark[]; body: RefObject<HTMLDivElement | null> },
): Mark[] {
  const mark = useMemo(() => find(full, passage)?.mark ?? null, [full, passage])
  useEffect(() => {
    if (mark && hl.body.current) scrollToAt(hl.body.current, mark.start, 'instant')
  }, [mark, hl.body])
  return useMemo(() => (mark ? [...hl.marks, mark] : hl.marks), [mark, hl.marks])
}

/** The sidebar's half, for a passage the stage does not draw. `inText`: the
 * stage draws the saved text (the article and PDF stages). */
export function CitedPassage({
  item,
  passage,
  inText,
}: {
  item: UIItem
  passage: Citation
  inText: boolean
}): ReactElement | null {
  // The stage asks for the same item, with its passages, in the same moment:
  // API.item makes the two one request.
  const found = find(useFullItem(item, true)?.item, passage)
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
