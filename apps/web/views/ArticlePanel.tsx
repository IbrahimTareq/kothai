// ArticlePanel.tsx — the stage for what is read: a saved article, which is
// anything linked that is not a repo, a Reddit post or a piece of platform media,
// and what was said in a video, an episode or an audio file (useListen).
//
// What it replaces: a bare screenshot of the page with a host pill over it, which
// showed the reader the one thing they had already seen (the page) and none of
// what they saved it for. An article reads top-down — image, masthead, headline,
// standfirst, way in — so this is laid out as the article itself is: the hero
// above, the publisher named under it, the headline set large and centred, the
// description as a standfirst, and the way back to the original as an outlined
// button (the page's one filled control is Capture). Under that, the article as it was saved, so it
// still reads once its site is gone.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { Mark } from '@kothai/api/highlights'
import { isMarkdown } from '@kothai/api/markdown'
import { youtubeVideoId } from '@kothai/api/youtube'
import { useCitedMarks } from '../components/Cited'
import { useHighlighting } from '../components/HighlightPill'
import { Icon } from '../components/icons'
import { KeyPoints } from '../components/KeyPoints'
import { Lede } from '../components/Lede'
import { Markdown } from '../components/Markdown'
import { API } from '../data/api'
import { useListen } from '../data/useListen'
import { sourceGlyph, sourceLabel } from '../domain/source'
import type { Citation, UIItem } from '../types'
import { Button } from '../ui/Button'

// `passage`: the one an Ask citation opened (Cited.tsx).
export function ArticlePanel({
  item,
  passage,
  ask,
}: {
  item: UIItem
  passage?: Citation | null
  ask?: ReactNode
}): ReactElement {
  const brand = sourceGlyph(item)
  const full = useFullItem(item, Boolean(passage))
  const hl = useHighlighting(item.id, full?.item)
  const marks = useCitedMarks(full?.item, passage, hl)
  const listen = useListen(item, full?.item, marks, full?.replace ?? (() => {}))
  const article = useSavedText(full, marks)
  const saved = listen.transcript ?? article
  // A video is watched where the picture would be; it has its own way out in the
  // sidebar, beside the reels.
  const video = youtubeVideoId(item.url ?? '') !== null
  return (
    <div className="exp-article">
      {video && listen.player}
      {item.thumb && !video && (
        <img
          className="exp-article-hero"
          src={item.thumb}
          alt={item.title || ''}
          loading="lazy"
          onClick={() => item.url && window.open(item.url, '_blank')}
        />
      )}
      <div className="exp-article-src">
        <Icon name={brand || (item.type === 'audio' ? 'audio' : 'article')} size={15} />
        {item.siteName || item.host || sourceLabel(item)}
      </div>
      <h2 className="exp-article-title">{item.title || item.host || 'Untitled'}</h2>
      <Lede note={item.note || ''} gist={item.summary || ''} />
      <KeyPoints points={full?.item?.points ?? []} />
      <div className="exp-article-ways">
        {item.url && !video && (
          <Button asChild size="lg">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <Icon name={brand ? `open-${brand}` : 'article'} size={brand ? 18 : 14} /> Read the original
            </a>
          </Button>
        )}
        {ask}
      </div>
      {!video && listen.player}
      {listen.state}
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
//
// An episode being transcribed is asked for again every few seconds: nothing on
// its card changes while it is, so the board has nothing to say of it.
const LISTEN_MS = 4_000
export function useFullItem(item: UIItem, passages = false): { item?: UIItem; replace: (item: UIItem) => void } | null {
  const [got, setGot] = useState<{ id: string; item?: UIItem } | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (item.pending) return
    let live = true
    API.item(item.id, passages)
      .then(fresh => live && setGot({ id: item.id, item: fresh }))
      // One that failed while it was watched leaves what is on screen.
      .catch(() => live && setGot(had => (had?.id === item.id && had.item ? { ...had } : { id: item.id })))
    return () => {
      live = false
    }
  }, [item.id, item.pending, passages, again])
  useEffect(() => {
    if (got?.id !== item.id || got.item?.audio?.state !== 'waiting') return
    const timer = setTimeout(() => setAgain(n => n + 1), LISTEN_MS)
    return () => clearTimeout(timer)
  }, [got, item.id])
  const replace = useCallback((fresh: UIItem) => setGot({ id: fresh.id, item: fresh }), [])
  return got?.id === item.id ? { item: got.item, replace } : null
}

function useSavedText(fresh: { item?: UIItem } | null, marks: Mark[]): ReactElement | null {
  // Memoised with Markdown for the same reason: this re-renders per keystroke.
  const page = useMemo(
    () =>
      (fresh?.item?.textSource === 'page' || fresh?.item?.textSource === 'captions') && fresh.item.text
        ? fresh.item.text.split(/\n+/).map((p, i) => (p.trim() ? <p key={i}>{p}</p> : null))
        : null,
    [fresh?.item],
  )
  if (!fresh) return null
  // Quiet, but said: a failed fetch is not the same as no saved copy.
  if (!fresh.item) return <p className="exp-article-problem">Couldn’t load the saved copy.</p>
  if (isMarkdown(fresh.item.textSource) && fresh.item.text) return <Markdown text={fresh.item.text} marks={marks} />
  // Saved before articles were kept as Markdown, or captions before their times
  // were: plain text, a paragraph a line, with no offsets to keep a highlight by.
  return page && <div className="ai-lead">{page}</div>
}
