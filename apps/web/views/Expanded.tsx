// Expanded.tsx — full-screen overlay for a single saved item. The stage on the
// left (MainPanel.tsx: GitHub repo card, Reddit post, media reel, or article)
// and an editable metadata sidebar (title, source, tags, mind note, actions)
// on the right.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/icons'
import { CAT } from '../domain/categories'
import { AskItem } from '../components/AskItem'
import { CitedPassage } from '../components/Cited'
import { FoundSection } from '../components/Found'
import { HighlightsSection } from '../components/Highlights'
import { useFullItem } from './ArticlePanel'
import { MainPanel } from './MainPanel'
import { relTime } from '../util/format'
import { isMediaFirst, sourceGlyph, sourceLabel } from '../domain/source'
import { byPath, spaceLabel } from '../domain/spaceTree'
import { lockAxis, shouldDismiss, navDirection, type Axis } from '../layout/swipe'
import { useScrollEdges } from '../layout/useScrollEdges'
import type { Found } from '@kothai/api'
import type { Citation, Space, UIItem } from '../types'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Dialog } from '../ui/Dialog'
import { Menu } from '../ui/Menu'
import { Textarea } from '../ui/Input'
import { Tooltip } from '../ui/Tooltip'
import { writeClipboard } from '../util/clipboard'

// ---- overlay + editable sidebar ---------------------------------------------

interface ExpandedProps {
  item: UIItem
  onClose: () => void
  onDelete: (item: UIItem) => void
  onUpdate: (id: string, patch: { tags?: string[]; note?: string }) => void
  onRetag: (id: string) => void
  onRemoveFind: (item: UIItem, find: Found) => void
  spaces: Space[]
  onAddTo: (cid: string, itemId: string) => void
  onRemoveFrom: (cid: string, itemId: string) => void
  // Touch-only (see the pointerType guard below): swipe left/right on the
  // main panel to step to the neighbouring item on whatever board this was
  // opened from. -1 = previous, 1 = next. The caller decides whether a
  // neighbour actually exists — asking for one that doesn't just springs
  // the drag back, same as not clearing the commit distance at all.
  onNav?: (dir: -1 | 1) => void
  // True while this item's carousel slides are still being fetched (App owns
  // that request). Drives the "Loading slides" affordance on the media panel.
  slidesLoading?: boolean
  // The passage an Ask citation opened this at (`?passage=`), or none.
  passage?: Citation | null
  // No model to answer: "Ask about this" is not offered.
  llmOff?: boolean
}

export function ExpandedView({
  item,
  onClose,
  onDelete,
  onUpdate,
  onRetag,
  onRemoveFind,
  spaces,
  onAddTo,
  onRemoveFrom,
  onNav,
  slidesLoading,
  passage: opened = null,
  llmOff = false,
}: ExpandedProps) {
  // Of the save it was opened on: a swipe to the next leaves the chat behind, and
  // the passage its answer opened.
  const [chat, setChat] = useState<{ on: string; passage: Citation | null } | null>(null)
  const asking = chat?.on === item.id
  const passage = (asking && chat.passage) || opened
  const hasText = Boolean(useFullItem(item)?.item?.text?.trim())
  const [tags, setTags] = useState<string[]>(item.tags || [])
  const [note, setNote] = useState<string>(item.note || '')
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState<boolean | null>(null) // test/client/clipboard
  const copyLabel = copied ? 'Copied' : copied === false ? 'Couldn’t copy' : 'Copy link'
  const copyLink = async () => item.url && setCopied(await writeClipboard(item.url))
  const [draft, setDraft] = useState('')
  const brand = sourceGlyph(item)

  // ---- touch gestures on the main panel: swipe down to dismiss, swipe
  // left/right to step to the neighbouring item -----------------------------
  // dragY drives the shell's live-follow transform while a dismiss drag is in
  // progress; `dragging` toggles the CSS transition off during that follow
  // and back on for the spring-back, the same technique Carousel.tsx uses for
  // its own drag state (see .carousel-stage.dragging in expanded.css).
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  // Ref, not state: written on every pointermove, and only ever read inside
  // the handlers themselves — turning it into state would re-render the
  // whole overlay on every pixel of movement for no one's benefit.
  const gesture = useRef<{ axis: Axis; startX: number; startY: number } | null>(null)

  // The main panel is the one place in this view that's often taller than
  // its box — an article's hero/headline/standfirst stack is the clearest
  // case, but a long code block or Reddit post do it too. .exp-main already
  // scrolls (overflow:auto); this is only the affordance that says so. Same
  // fade-mask module and the same reasoning as the Everything filter bar and
  // a space's rule strip: a box that scrolls with no sign of it reads as
  // content that's simply missing, not as more to reveal.
  // resetScroll: a swipe to the neighbouring item swaps MainPanel's content but
  // leaves this same scrollable div in place, so without it the old scroll
  // position would carry over onto content it was never scrolled against — the
  // new item could open already "scrolled" partway down.
  const { ref: mainRef, className: mainFade } = useScrollEdges('y', [item.id], { resetScroll: true })

  // On a phone a reading stage scrolls the panel, which outlives a swipe as
  // .exp-main does.
  useEffect(() => {
    const panel = mainRef.current?.parentElement
    if (panel) panel.scrollTop = 0
  }, [item.id, mainRef])

  const inSpaces = spaces.filter(c => c.itemIds.includes(item.id))
  const leave = (c: Space) => onRemoveFrom(c.id, item.id)
  const openSpaces = spaces.filter(c => !c.itemIds.includes(item.id))

  // reset local editing state when a different item is opened
  useEffect(() => {
    setTags(item.tags || [])
    setNote(item.note || '')
    setAdding(false)
    setDraft('')
    // A nav swipe already resets these itself before the item changes, but a
    // deep link or a jump from an Ask citation opens a different item without
    // going through that path — this is the backstop that guarantees no
    // leftover drag offset survives into a freshly opened item either way.
    gesture.current = null
    setDragging(false)
    setDragY(0)
  }, [item.id, item.tags, item.note])

  // Only ever attaches on a touch pointer (see the guard in onGestureStart),
  // so a mouse drag — text selection inside a note or a code block, most
  // obviously — is completely untouched on desktop.
  //
  // Deliberately skipped when .exp-main's own content scrolls (a tall code
  // block, a long article): rather than fighting the browser's native touch
  // scroll with `touch-action` and a scroll-position check (the standard but
  // fiddlier way to do this), an item whose content overflows just keeps
  // scrolling exactly as it did before this existed. After the height/
  // containment fixes above this is the rare case, not the common one — most
  // panels now fit inside .exp-main's fixed share of the screen with room to
  // spare, so gestures are live almost everywhere that matters.
  const onGestureStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return
    // A reading stage on a phone scrolls the whole panel instead (expanded.css).
    const scrolls = (el: HTMLElement | null) => !!el && el.scrollHeight > el.clientHeight + 1
    if (scrolls(e.currentTarget) || scrolls(e.currentTarget.parentElement)) return
    // Let the carousel deck own its own horizontal drag entirely — both it
    // and this handler claim the horizontal axis, and both are listening on
    // overlapping DOM, so only one of them may pick up a given gesture.
    if ((e.target as HTMLElement).closest('.carousel-stage')) return
    gesture.current = { axis: 'none', startX: e.clientX, startY: e.clientY }
  }
  const onGestureMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g) return
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    g.axis = lockAxis(g.axis, dx, dy)
    // Only a downward drag gets a live follow — dragging up has nothing to
    // reveal, so it is left inert rather than snapping in the wrong direction.
    if (g.axis === 'vertical' && dy > 0) {
      if (!dragging) setDragging(true)
      setDragY(dy)
    }
  }
  const onGestureEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    if (g.axis === 'vertical') {
      setDragging(false)
      if (shouldDismiss(dy)) {
        onClose()
        return
      }
      setDragY(0)
      return
    }
    if (g.axis === 'horizontal') {
      const dir = navDirection(dx)
      if (dir !== 0) onNav?.(dir)
    }
  }
  // A cancelled gesture (an incoming call, the OS swipe-back gesture taking
  // over) gets exactly the spring-back treatment — never a dismiss or a nav,
  // since the browser is telling us it didn't complete.
  const onGestureCancel = () => {
    gesture.current = null
    setDragging(false)
    setDragY(0)
  }

  const commitTags = (next: string[]) => {
    setTags(next)
    onUpdate(item.id, { tags: next })
  }
  const addTag = () => {
    const t = draft.trim()
    if (t && !tags.includes(t)) commitTags([...tags, t])
    setDraft('')
    setAdding(false)
  }
  const removeTag = (t: string) => commitTags(tags.filter(x => x !== t))
  const commitNote = () => {
    if (note !== (item.note || '')) onUpdate(item.id, { note: note })
  }

  // brand glyph + label, shared by the linked and unlinked forms below
  const srcInner = (
    <>
      <Icon name={brand || (item.url ? 'external' : CAT[item.type].glyph)} size={12} />
      {sourceLabel(item)}
    </>
  )

  const title = item.title || 'Untitled'
  // The reading stages print the title and the gist themselves; no other stage does.
  const staged =
    item.type === 'pdf' ||
    item.type === 'audio' ||
    brand === 'youtube' ||
    (item.type === 'link' && !['github', 'reddit'].includes(brand ?? '') && !isMediaFirst(item))

  // The way out to the thing itself, unless the stage has its own button for it:
  // the reading, repo and post stages do, and so does a PDF.
  const original = item.type === 'image' || isMediaFirst(item) ? (item.url ?? item.file) : null

  const ask = hasText && !asking && !llmOff && (
    <Button size={staged ? 'lg' : undefined} onClick={() => setChat({ on: item.id, passage: null })}>
      Ask about this
    </Button>
  )

  // Follows the drag 1:1 and fades toward (never quite reaching) transparent,
  // so the board underneath is visibly there before the release decides
  // whether the gesture actually commits.
  const shellStyle: React.CSSProperties | undefined = dragY
    ? { transform: `translateY(${dragY}px)`, opacity: Math.max(0.35, 1 - dragY / 600) }
    : undefined

  return (
    <Dialog
      title={title}
      onClose={onClose}
      overlayClassName="exp-overlay"
      className={`exp-shell${staged ? ' reading' : ''}${asking ? ' asking' : ''}${dragging ? ' dragging' : ''}`}
      style={shellStyle}
    >
      <Button size="icon" className="exp-close" aria-label="Close" onClick={onClose}>
        <Icon name="close" size={16} />
      </Button>
      {/* The gesture area. Pointer handlers live here (not on .exp-shell or
            .exp-overlay) so .exp-side's own vertical scroll — the tags/notes/
            spaces form — is never in competition with them. */}
      <div
        className={`exp-main${mainFade}`}
        ref={mainRef}
        onPointerDown={onGestureStart}
        onPointerMove={onGestureMove}
        onPointerUp={onGestureEnd}
        onPointerCancel={onGestureCancel}
      >
        <MainPanel item={item} slidesLoading={slidesLoading} passage={passage} ask={staged ? ask : null} />
      </div>

      <aside className="exp-side">
        {asking ? (
          <AskItem
            key={item.id}
            item={item}
            onCite={p => setChat({ on: item.id, passage: { ...p } })}
            onClose={() => setChat(null)}
          />
        ) : (
          <>
            <div className="exp-side-scroll">
              {!staged && <h2 className="exp-title">{title}</h2>}
              <div className="exp-meta">
                {item.url ? (
                  <a className="exp-src" href={item.url} target="_blank" rel="noreferrer">
                    {srcInner}
                  </a>
                ) : (
                  <span className="exp-src">{srcInner}</span>
                )}
                <span>{relTime(item.ts)}</span>
              </div>
              {!staged && item.summary && <p className="exp-gist">{item.summary}</p>}
              {passage !== null && <CitedPassage item={item} passage={passage} inText={staged} />}
              <FoundSection finds={item.found} onRemove={f => onRemoveFind(item, f)} />
              <HighlightsSection id={item.id} />
              {/* Labels, not titles, and no rules or counts: hardly an item has a note or
              a space, and three titled boxes made reading one look like filling in a form. */}
              <section className="exp-sec">
                <h3 className="exp-sec-h eyebrow">Tags</h3>
                <div className="exp-tags">
                  {tags.map(t => (
                    <Chip compact key={t} removeLabel={`Remove tag ${t}`} onRemove={() => removeTag(t)}>
                      {t}
                    </Chip>
                  ))}
                  {adding ? (
                    <input
                      className="exp-tag-input"
                      autoFocus
                      value={draft}
                      aria-label="New tag"
                      placeholder="Tag…"
                      onChange={e => setDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') addTag()
                        if (e.key === 'Escape') {
                          setAdding(false)
                          setDraft('')
                        }
                      }}
                      onBlur={addTag}
                    />
                  ) : (
                    <Chip compact add onClick={() => setAdding(true)}>
                      + Tag
                    </Chip>
                  )}
                  {/* the only sign a re-tag took, now that it is asked for from a menu */}
                  {item.pending && <span className="exp-tagging">Tagging…</span>}
                </div>
              </section>

              <section className="exp-sec">
                <h3 className="exp-sec-h eyebrow">{item.type === 'note' ? 'Text' : 'Note'}</h3>
                {/* a note's own words are what the page is for, so they keep the field's box */}
                <Textarea
                  className={item.type === 'note' ? 'exp-text' : 'exp-note'}
                  rows={1}
                  aria-label={item.type === 'note' ? 'Text' : 'Note'}
                  placeholder={item.type === 'note' ? 'Type the note…' : 'Add a note…'}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  onBlur={commitNote}
                />
              </section>

              <section className="exp-sec">
                <h3 className="exp-sec-h eyebrow">Spaces</h3>
                <div className="exp-tags">
                  {inSpaces.map(c => (
                    <Chip compact key={c.id} removeLabel={`Remove from ${c.name}`} onRemove={() => leave(c)}>
                      {c.tags.length > 0 && <Icon name="spark" size={11} />}
                      <span className="exp-space">{spaceLabel(spaces, c.id)}</span>
                    </Chip>
                  ))}
                  <Menu
                    empty={spaces.length ? 'In every space' : 'No spaces yet'}
                    trigger={
                      <Chip compact add>
                        + Add to space
                      </Chip>
                    }
                    items={byPath(openSpaces, spaces).map(c => ({
                      key: c.id,
                      label: spaceLabel(spaces, c.id),
                      trailing: c.tags.length > 0 && (
                        <span title="Smart space">
                          <Icon name="spark" size={11} />
                        </span>
                      ),
                      onSelect: () => onAddTo(c.id, item.id),
                    }))}
                  />
                </div>
              </section>
            </div>

            <div className="exp-side-actions">
              {!staged && ask}
              {original && (
                <Button asChild>
                  <a href={original} target="_blank" rel="noopener noreferrer">
                    {brand && <Icon name={`open-${brand}`} />}
                    {!item.url ? 'Open image' : brand ? `Open on ${sourceLabel(item)}` : 'Open original'}
                  </a>
                </Button>
              )}
              <Menu
                empty=""
                align="end"
                onOpenChange={open => !open && setCopied(null)}
                trigger={
                  <Tooltip label="More">
                    <Button size="icon" tone="ghost" className="exp-more" aria-label="Item actions">
                      <Icon name="more" size={16} />
                    </Button>
                  </Tooltip>
                }
                items={[
                  // stays open, so its row can say whether the copy took
                  ...(item.url ? [{ key: 'copy', label: copyLabel, keepOpen: true, onSelect: copyLink }] : []),
                  ...(item.pending ? [] : [{ key: 'retag', label: 'Re-tag', onSelect: () => onRetag(item.id) }]),
                  {
                    key: 'delete',
                    label: 'Delete',
                    onSelect: () => {
                      onDelete(item)
                      onClose()
                    },
                  },
                ]}
              />
            </div>
          </>
        )}
      </aside>
    </Dialog>
  )
}
