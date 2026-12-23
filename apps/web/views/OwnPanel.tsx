// OwnPanel.tsx — the expanded stage for what was saved as itself rather than
// linked: an image, a PDF or a note. Each has no page to go back to, so the
// stage is the thing itself.
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Icon } from '../components/icons'
import { Lede } from '../components/Lede'
import { Markdown } from '../components/Markdown'
import { API } from '../data/api'
import type { UIItem } from '../types'

export function OwnPanel({ item }: { item: UIItem }): ReactElement {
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
  return <PdfPanel item={item} title={title} />
}

// Why a PDF could not be read is on the item in full, not on its card, so it
// is asked for whenever the reading stops.
function PdfPanel({ item, title }: { item: UIItem; title: string }): ReactElement {
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    setProblem(null)
    if (item.pending) return
    let live = true
    API.item(item.id)
      .then(fresh => live && setProblem(fresh.problem ?? null))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [item.id, item.pending])
  return (
    <div className="exp-article">
      <div className="exp-article-src">
        <Icon name="article" size={15} /> PDF
      </div>
      <h1 className="exp-article-title">{title}</h1>
      <Lede note={item.note || ''} gist={item.summary || ''} />
      {item.file && (
        <a className="exp-article-cta" href={item.file} target="_blank" rel="noopener noreferrer">
          <Icon name="article" size={14} /> Open PDF
        </a>
      )}
      {problem && <p className="exp-article-problem">{problem}</p>}
    </div>
  )
}
