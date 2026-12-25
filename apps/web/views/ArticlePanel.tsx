// ArticlePanel.tsx — the stage for a saved article: anything linked that is
// not a repo, a Reddit post or a piece of platform media.
//
// What it replaces: a bare screenshot of the page with a host pill over it, which
// showed the reader the one thing they had already seen (the page) and none of
// what they saved it for. An article reads top-down — image, masthead, headline,
// standfirst, way in — so this is laid out as the article itself is: the hero
// above, the publisher named under it, the headline set large and centred, the
// description as a standfirst, and the way back to the original as an outlined
// button (the page's one filled control is Capture). Under that, the article as it was saved, so it
// still reads once its site is gone.
import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { Mark } from '@kothai/api/highlights'
import { isMarkdown } from '@kothai/api/markdown'
import { useCitedMarks } from '../components/Cited'
import { useHighlighting } from '../components/HighlightPill'
import { Icon } from '../components/icons'
import { KeyPoints } from '../components/KeyPoints'
import { Lede } from '../components/Lede'
import { Markdown } from '../components/Markdown'
import { API } from '../data/api'
import { sourceGlyph, sourceLabel } from '../domain/source'
import type { Citation, UIItem } from '../types'
import { Button } from '../ui/Button'

// `passage`: the one an Ask citation opened (Cited.tsx).
export function ArticlePanel({ item, passage }: { item: UIItem; passage?: Citation | null }): ReactElement {
  const brand = sourceGlyph(item)
  const full = useFullItem(item, Boolean(passage))
  const hl = useHighlighting(item.id, full?.item)
  const saved = useSavedText(full, useCitedMarks(full?.item, passage, hl))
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
      <h2 className="exp-article-title">{item.title || item.host || 'Untitled'}</h2>
      <Lede note={item.note || ''} gist={item.summary || ''} />
      <KeyPoints points={full?.item?.points ?? []} />
      {item.url && (
        <Button asChild size="lg">
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            <Icon name={brand ? `open-${brand}` : 'article'} size={brand ? 18 : 14} /> Read the original
          </a>
        </Button>
      )}
      {saved && (
        <div className="exp-article-body" ref={hl.body} onClick={hl.onClick}>
          {saved}
          {hl.pill}
        </div>
      )}
    </div>
  )
}

// The board's cards carry no page text or key points, so it is asked for when the stage
// opens, and again once a fetch still under way has finished. The answer is
// kept with the id it is for: cleared only by the effect, the last article
// showed under the next one's masthead for a frame after a swipe.
// `passages`: with every passage it has, for a citation to find its own in.
export function useFullItem(item: UIItem, passages = false): { item?: UIItem } | null {
  const [got, setGot] = useState<{ id: string; item?: UIItem } | null>(null)
  useEffect(() => {
    if (item.pending) return
    let live = true
    API.item(item.id, passages)
      .then(fresh => live && setGot({ id: item.id, item: fresh }))
      .catch(() => live && setGot({ id: item.id }))
    return () => {
      live = false
    }
  }, [item.id, item.pending, passages])
  return got?.id === item.id ? got : null
}

function useSavedText(fresh: { item?: UIItem } | null, marks: Mark[]): ReactElement | null {
  // Memoised with Markdown for the same reason: this re-renders per keystroke.
  const page = useMemo(
    () =>
      fresh?.item?.textSource === 'page' && fresh.item.text
        ? fresh.item.text.split(/\n+/).map((p, i) => (p.trim() ? <p key={i}>{p}</p> : null))
        : null,
    [fresh?.item],
  )
  if (!fresh) return null
  // Quiet, but said: a failed fetch is not the same as no saved copy.
  if (!fresh.item) return <p className="exp-article-problem">Couldn’t load the saved copy.</p>
  if (isMarkdown(fresh.item.textSource) && fresh.item.text) return <Markdown text={fresh.item.text} marks={marks} />
  // Saved before articles were kept as Markdown: plain text, a paragraph a line,
  // with no offsets to keep a highlight by.
  return page && <div className="ai-lead">{page}</div>
}
