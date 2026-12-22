// ArticlePanel.tsx — the stage for a saved article: anything linked that is
// not a repo, a Reddit post or a piece of platform media.
//
// What it replaces: a bare screenshot of the page with a host pill over it, which
// showed the reader the one thing they had already seen (the page) and none of
// what they saved it for. An article reads top-down — image, masthead, headline,
// standfirst, way in — so this is laid out as the article itself is: the hero
// above, the publisher named under it, the headline set large and centred, the
// description as a standfirst, and the way back to the original as the one
// filled control on the stage. Under that, the article as it was saved, so it
// still reads once its site is gone.
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Icon } from '../components/icons'
import { Markdown } from '../components/Markdown'
import { API } from '../data/api'
import { sourceGlyph, sourceLabel } from '../domain/source'
import type { UIItem } from '../types'

export function ArticlePanel({ item }: { item: UIItem }): ReactElement {
  const brand = sourceGlyph(item)
  const lede = item.note || item.summary
  const saved = useSavedText(item)
  return (
    <div className="exp-article">
      {item.thumb && (
        <img
          className="exp-article-hero"
          src={item.thumb}
          alt={item.title || ''}
          loading="lazy"
          onClick={() => item.url && window.open(item.url, '_blank')}
        />
      )}
      <div className="exp-article-src">
        <Icon name={brand || 'article'} size={15} />
        {item.siteName || item.host || sourceLabel(item)}
      </div>
      <h1 className="exp-article-title">{item.title || item.host || 'Untitled'}</h1>
      {lede && <p className="exp-article-lede">{lede}</p>}
      {item.url && (
        <a className="exp-article-cta" href={item.url} target="_blank" rel="noreferrer">
          <Icon name="article" size={14} /> Read the original
        </a>
      )}
      {saved && <div className="exp-article-body">{saved}</div>}
    </div>
  )
}

// The board's cards carry no page text, so it is asked for when the stage
// opens, and again once a fetch still under way has finished.
function useSavedText(item: UIItem): ReactElement | null {
  const [fresh, setFresh] = useState<UIItem | null>(null)
  useEffect(() => {
    setFresh(null)
    if (item.pending) return
    let live = true
    API.item(item.id)
      .then(got => live && setFresh(got))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [item.id, item.pending])
  if (!fresh?.text) return null
  if (fresh.textSource === 'article') return <Markdown text={fresh.text} />
  // Saved before articles were kept as Markdown: plain text, a paragraph a line.
  if (fresh.textSource !== 'page') return null
  return <div className="ai-lead">{fresh.text.split(/\n+/).map((p, i) => (p.trim() ? <p key={i}>{p}</p> : null))}</div>
}
