// OwnPanel.tsx — the expanded stage for what was saved as itself rather than
// linked: an image, a PDF or a note. Each has no page to go back to, so the
// stage is the thing itself.
import { Fragment, useEffect, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Icon } from '../components/icons'
import { API } from '../data/api'
import { parseMarkdown, type Inline } from '../util/markdown'
import type { UIItem } from '../types'

// The same subset Ask answers render (util/markdown.ts), without their
// citations: a note is written the way a model writes an answer.
function spans(list: Inline[]): ReactNode[] {
  return list.map((s, i) => {
    if (s.kind === 'br') return <br key={i} />
    if (s.kind === 'code')
      return (
        <code key={i} className="ai-code">
          {s.text}
        </code>
      )
    if (s.kind === 'strong') return <strong key={i}>{s.text}</strong>
    if (s.kind === 'em') return <em key={i}>{s.text}</em>
    return <Fragment key={i}>{s.text}</Fragment>
  })
}

function NoteBody({ text }: { text: string }): ReactElement {
  return (
    <div className="ai-lead exp-note-body">
      {parseMarkdown(text).map((b, i) => {
        if (b.kind === 'pre')
          return (
            <pre key={i} className="ai-pre">
              <code>{b.text}</code>
            </pre>
          )
        if (b.kind === 'ul' || b.kind === 'ol') {
          const items = b.items.map((it, j) => <li key={j}>{spans(it)}</li>)
          return b.kind === 'ol' ? (
            <ol key={i} className="ai-list" start={b.start}>
              {items}
            </ol>
          ) : (
            <ul key={i} className="ai-list">
              {items}
            </ul>
          )
        }
        return (
          <p key={i} className={b.kind === 'h' ? 'ai-h' : undefined}>
            {spans(b.spans)}
          </p>
        )
      })}
    </div>
  )
}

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
  if (item.type === 'note') return <NoteBody text={item.note || ''} />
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
      {item.file && (
        <a className="exp-article-cta" href={item.file} target="_blank" rel="noopener noreferrer">
          <Icon name="article" size={14} /> Open PDF
        </a>
      )}
      {problem && <p className="exp-article-problem">{problem}</p>}
    </div>
  )
}
