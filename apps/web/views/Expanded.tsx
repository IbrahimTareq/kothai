// Expanded.tsx — full-screen overlay for a single saved item. A brand-specific
// main panel on the left (GitHub repo card, Reddit post, media reel, or article
// stage) and an editable metadata sidebar (title, source, tags, mind note,
// actions) on the right.
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Icon, CAT } from '../components/icons'
import { Carousel } from '../components/Carousel'
import { HighlightsSection } from '../components/Highlights'
import { ArticlePanel } from './ArticlePanel'
import { OwnPanel } from './OwnPanel'
import { relTime, imgGradient } from '../util/format'
import { isMediaFirst, sourceGlyph, sourceLabel, githubParts } from '../domain/source'
import { byPath, spaceLabel } from '../domain/spaceTree'
import { lockAxis, shouldDismiss, navDirection, type Axis } from '../layout/swipe'
import { useScrollEdges } from '../layout/useScrollEdges'
import type { Space, UIItem } from '../types'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Dialog } from '../ui/Dialog'
import { Menu } from '../ui/Menu'
import { Textarea } from '../ui/Input'
import { Tooltip } from '../ui/Tooltip'
import { writeClipboard } from '../util/clipboard'

function openUrl(url?: string | null) {
  if (url) window.open(url, '_blank')
}

// ---- per-brand / per-type main panels ---------------------------------------

function GithubPanel({ item }: { item: UIItem }): ReactElement {
  const { owner, repo } = githubParts(item.url)
  return (
    <div className="exp-card">
      <div className="exp-card-logo">
        <Icon name="github" size={44} />
      </div>
      <Field label="Project name" value={repo || item.title || ''} big />
      {item.note && <Field label="Description" value={item.note} />}
      {(owner || item.siteName) && <Field label="Owner" value={owner || item.siteName || ''} />}
      <Button asChild size="lg">
        <a href={item.url ?? undefined} target="_blank" rel="noopener noreferrer">
          <Icon name="github" size={14} /> View on GitHub
        </a>
      </Button>
    </div>
  )
}

function RedditPanel({ item }: { item: UIItem }): ReactElement {
  return (
    <div className="exp-card reddit">
      <div className="exp-reddit-head">
        <Icon name="reddit" size={56} />
      </div>
      <div className="exp-reddit-body">
        <div className="exp-reddit-tag">reddit</div>
        <div className="exp-reddit-text">{item.title || item.note}</div>
        {item.url && (
          <Button asChild size="lg">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <Icon name="reddit" size={14} /> View on Reddit
            </a>
          </Button>
        )}
      </div>
    </div>
  )
}

function MediaPanel({ item, slidesLoading }: { item: UIItem; slidesLoading?: boolean }): ReactElement {
  const brand = sourceGlyph(item)
  const media = item.thumb
  // A multi-photo post is a deck to swipe through, not one cropped still. The
  // play glyph is deliberately dropped here: every slide is a photo, so the
  // only thing left to signal is which slide you're on, which the dots do.
  if (item.slides && item.slides.length > 1) {
    return (
      <Carousel
        slides={item.slides}
        alt={item.title || ''}
        onOpen={() => openUrl(item.url)}
        badge={
          brand ? (
            <span className="exp-media-badge">
              <Icon name={brand} size={15} />
            </span>
          ) : null
        }
      />
    )
  }
  return (
    <div className="exp-media" onClick={() => openUrl(item.url)}>
      <div
        className="exp-media-frame"
        style={media ? undefined : { background: imgGradient((item.title || 'v').length * 7) }}
      >
        {media && <img className={slidesLoading ? 'loading' : ''} src={media} alt={item.title || ''} loading="lazy" />}
        {item.type === 'video' && (
          <div className="exp-play">
            <Icon name="play" size={30} />
          </div>
        )}
        {brand && (
          <span className="exp-media-badge">
            <Icon name={brand} size={15} />
          </span>
        )}
        {slidesLoading && <SlidesLoading />}
      </div>
    </div>
  )
}

// Shown over the single thumbnail while the server is still pulling an
// Instagram post's remaining slides (see the API.slides effect in App.tsx).
// A sidecar with a dozen photos can take several seconds to come back, and
// until it does the view is indistinguishable from a one-image post — so the
// deck being on its way is the one thing worth saying.
function SlidesLoading(): ReactElement {
  return (
    <div className="exp-slides-loading" role="status">
      <span className="exp-slides-dots">
        <span />
        <span />
        <span />
      </span>
      Loading carousel
    </div>
  )
}

function Field({ label, value, big }: { label: string; value: string; big?: boolean }): ReactElement {
  return (
    <div className="exp-field">
      <div className="exp-field-label eyebrow">{label}</div>
      <div className={`exp-field-val${big ? ' big' : ''}`}>{value}</div>
    </div>
  )
}

function MainPanel({ item, slidesLoading }: { item: UIItem; slidesLoading?: boolean }): ReactElement {
  if (item.type === 'image' || item.type === 'pdf' || item.type === 'note') return <OwnPanel item={item} />
  const brand = sourceGlyph(item)
  if (brand === 'github') return <GithubPanel item={item} />
  if (brand === 'reddit') return <RedditPanel item={item} />
  if (isMediaFirst(item)) return <MediaPanel item={item} slidesLoading={slidesLoading} />
  return <ArticlePanel item={item} />
}

// ---- overlay + editable sidebar ---------------------------------------------

interface ExpandedProps {
  item: UIItem
  onClose: () => void
  onDelete: (item: UIItem) => void
  onUpdate: (id: string, patch: { tags?: string[]; note?: string }) => void
  onRetag: (id: string) => void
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
}

export function ExpandedView({
  item,
  onClose,
  onDelete,
  onUpdate,
  onRetag,
  spaces,
  onAddTo,
  onRemoveFrom,
  onNav,
  slidesLoading,
}: ExpandedProps) {
  const [tags, setTags] = useState<string[]>(item.tags || [])
  const [note, setNote] = useState<string>(item.note || '')
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState<boolean | null>(null) // test/client/clipboard
  const copyLabel = copied ? 'Copied' : copied === false ? "Couldn't copy" : 'Copy link'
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
    if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight + 1) return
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
  // The article and PDF stages print the gist themselves (Lede); no other stage does.
  const staged =
    item.type === 'pdf' || (item.type === 'link' && !['github', 'reddit'].includes(brand ?? '') && !isMediaFirst(item))

  // The way out to the thing itself, unless the stage has its own button for it:
  // the reading, repo and post stages do, and so does a PDF.
  const original = item.type === 'image' || isMediaFirst(item) ? (item.url ?? item.file) : null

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
      className={`exp-shell${dragging ? ' dragging' : ''}`}
      style={shellStyle}
    >
      <Button size="icon" className="exp-close-m" aria-label="Close" onClick={onClose}>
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
        <MainPanel item={item} slidesLoading={slidesLoading} />
      </div>

      <aside className="exp-side">
        <div className="exp-side-scroll">
          <h2 className="exp-title">{title}</h2>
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
          {original && (
            <Button asChild>
              <a href={original} target="_blank" rel="noopener noreferrer">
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
      </aside>
    </Dialog>
  )
}
