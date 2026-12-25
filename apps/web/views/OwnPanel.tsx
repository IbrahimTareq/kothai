// OwnPanel.tsx — the expanded stage for what was saved as itself rather than
// linked: an image, a PDF or a note. Each has no page to go back to, so the
// stage is the thing itself.
import type { ReactElement, ReactNode } from 'react'
import { useCitedMarks } from '../components/Cited'
import { useHighlighting } from '../components/HighlightPill'
import { Icon } from '../components/icons'
import { KeyPoints } from '../components/KeyPoints'
import { Lede } from '../components/Lede'
import { Markdown } from '../components/Markdown'
import { PdfText } from '../components/PdfText'
import type { Citation, UIItem } from '../types'
import { Button } from '../ui/Button'
import { useFullItem } from './ArticlePanel'

// `passage`: the one an Ask citation opened (Cited.tsx); only a PDF's text
// draws it.
export function OwnPanel({
  item,
  passage,
  ask,
}: {
  item: UIItem
  passage?: Citation | null
  ask?: ReactNode
}): ReactElement {
  const title = item.title || 'Untitled'
  if (item.type === 'image')
    return (
      <div className="exp-media">
        <div className="exp-media-frame">
          <img src={item.file || item.thumb || undefined} alt={title} />
        </div>
      </div>
    )
  // A note is written the way a model writes an answer, so it reads as one.
  if (item.type === 'note')
    return (
      <div className="exp-note-body">
        <Markdown text={item.note || ''} />
      </div>
    )
  return <PdfPanel item={item} title={title} passage={passage} ask={ask} />
}

// Its text, key points and why it could not be read are on the item in full,
// not on its card.
function PdfPanel({
  item,
  title,
  passage,
  ask,
}: {
  item: UIItem
  title: string
  passage?: Citation | null
  ask?: ReactNode
}): ReactElement {
  const fresh = useFullItem(item, Boolean(passage))
  const full = fresh?.item
  const hl = useHighlighting(item.id, full)
  const marks = useCitedMarks(full, passage, hl)
  // Not while it is being read again: the last attempt's reason is stale.
  const problem = !item.pending && full?.problem
  return (
    <div className="exp-article">
      <div className="exp-article-src">
        <Icon name="article" size={15} /> PDF
      </div>
      <h2 className="exp-article-title">{title}</h2>
      <Lede note={item.note || ''} gist={item.summary || ''} />
      <KeyPoints points={full?.points ?? []} />
      <div className="exp-article-ways">
        {item.file && (
          <Button asChild size="lg">
            <a href={item.file} target="_blank" rel="noopener noreferrer">
              <Icon name="article" size={14} /> Open PDF
            </a>
          </Button>
        )}
        {ask}
      </div>
      {problem && <p className="exp-article-problem">{problem}</p>}
      {fresh && !full && <p className="exp-article-problem">Couldn’t load the saved copy.</p>}
      {full?.textSource === 'file' && full.text && (
        <div className="exp-article-body" ref={hl.body} onClick={hl.onClick}>
          <PdfText text={full.text} marks={marks} />
          {hl.pill}
        </div>
      )}
    </div>
  )
}
