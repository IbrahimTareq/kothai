// Gallery.tsx — the Everything grid: search box, type/source filter chips,
// column toggle, item board, and capture FAB.
import { type ReactNode, useRef } from 'react'
import { Icon } from '../components/icons'
import { CAT, CATEGORIES } from '../domain/categories'
import { SOURCES } from '../domain/source'
import { ItemCard } from '../components/Cards'
import { WindowedBoard } from '../components/Board'
import type { Facets, ItemType } from '@kothai/api'
import type { Space, UIItem, ViewMode } from '../types'
import type { Slot } from '../data/pager'
import { useScrollEdges } from '../layout/useScrollEdges'
import { PageHeader } from '../ui/PageHeader'
import { Chip } from '../ui/Chip'
import { Segmented } from '../ui/Segmented'
import { Button } from '../ui/Button'
import { SectionHeader } from '../ui/SectionHeader'

// Rounded to what the estimate can honestly claim: a rate over the last few
// minutes, not a schedule.
function left(ms: number): string {
  const mins = ms / 60_000
  if (mins < 1) return 'under a minute left'
  const five = Math.max(5, Math.round(mins / 5) * 5)
  if (five < 60) return `about ${five} min left`
  return `about ${Math.round(mins / 30) / 2} h left`
}

// The line above the board while notes still wait for their labelling pass.
// An import's captions and thumbnails arrive in minutes and its tags over
// hours (one local model pass per post, 5-25s each). Without this, a post
// with its caption and no tags looked finished and wrong. Not exported:
// GalleryView is its only caller.
//
// No role="status": that makes the div a polite live region, so a screen
// reader would re-announce "Tagging N saved links…" on every poll (every
// 15s) for the hours a backlog can take. The repo's one other status role
// (RowStatus in apps/web/components/settings/SettingsRow.tsx) is for a
// one-off outcome, not a number that keeps ticking.
function TaggingBar({ count, eta }: { count: number; eta: number | null }) {
  return (
    <div className="tagging-bar">
      Tagging <b>{count}</b> saved link{count === 1 ? '' : 's'}
      {eta !== null && ` · ${left(eta)}`}
    </div>
  )
}

interface GalleryViewProps {
  nav: string
  view: ViewMode
  setView: (v: ViewMode) => void
  search: string
  setSearch: (s: string) => void
  searchFocus: boolean
  setSearchFocus: (b: boolean) => void
  deleteItem: (item: UIItem) => void
  slots: Slot[]
  /** Found by meaning and not by the search's words: shown under the exact ones. */
  similar: UIItem[]
  /** Still asking for `similar`: an empty board waits for it before saying so. */
  similarPending: boolean
  total: number
  ready: boolean
  /** The board could not be loaded, and the way to ask for it again. */
  failed: boolean
  retry: () => void
  /** Notes still waiting for their labelling pass, and how long the rate so
   *  far says that will take (null until there is a rate). */
  pendingTotal: number
  pendingEta: number | null
  onWindow: (first: number, last: number) => void
  /** Selected chip keys — types and sources mixed together.
   *  Empty means "All". */
  galFilter: string[]
  setGalFilter: (v: string[]) => void
  /** Opens quick capture: an empty archive's way to its first item. */
  onCapture: () => void
  /** Asks a search that found nothing as a question: text missed, meaning may not. */
  onAsk: (q: string) => void
  onDeclutter: () => void
  galSort: 'newest' | 'oldest'
  setGalSort: (v: 'newest' | 'oldest') => void
  /** Server counts over the search-filtered set, whatever chips are on. */
  facets: Facets
  onExpand: (item: UIItem) => void
  /** Drawn above the board, and scrolling with it. */
  lead: ReactNode
  spaces: Space[]
  addToSpace: (cid: string, itemId: string) => void
  removeFromSpace: (cid: string, itemId: string) => void
}

// virtual "categories" for the top-nav destinations that aren't storable types
const VIEW_CAT: Record<string, { label: string; glyph: string }> = {
  all: { label: 'Everything', glyph: 'all' },
  spaces: { label: 'Spaces', glyph: 'spark' },
}

export function GalleryView({
  nav,
  view,
  setView,
  search,
  setSearch,
  searchFocus,
  setSearchFocus,
  deleteItem,
  slots,
  similar,
  similarPending,
  total,
  ready,
  failed,
  retry,
  pendingTotal,
  pendingEta,
  onWindow,
  galFilter,
  setGalFilter,
  onCapture,
  onAsk,
  onDeclutter,
  galSort,
  setGalSort,
  facets,
  onExpand,
  lead,
  spaces,
  addToSpace,
  removeFromSpace,
}: GalleryViewProps) {
  const cat = CAT[nav as ItemType] || VIEW_CAT[nav] || { label: nav, glyph: 'all' }

  const scrollRef = useRef<HTMLDivElement>(null)

  // Chips are multi-select: each one toggles, and "All" is simply the empty
  // selection rather than a chip of its own that has to be deselected.
  const on = (key: string) => galFilter.includes(key)
  const toggle = (key: string) => setGalFilter(on(key) ? galFilter.filter(k => k !== key) : [...galFilter, key])

  // Only types/sources actually present in the (search-filtered) set, with
  // live counts straight from the server. A selected chip stays at 0:
  // deleting the last GitHub note under the GitHub filter otherwise hid the
  // chip and kept the filter, an empty board with nothing lit to say why.
  const shown = (c: { key: string; count: number }) => c.count > 0 || on(c.key)
  const typeChips = CATEGORIES.map(c => ({
    key: c.id as string,
    label: c.label,
    glyph: c.glyph,
    count: facets.types[c.id] || 0,
  })).filter(shown)
  const sourceChips = SOURCES.map(s => ({
    key: s.key,
    label: s.label,
    dot: s.dot,
    glyph: s.glyph,
    count: facets.sources[s.key] || 0,
  })).filter(shown)

  // The filter strip scrolls sideways (11 chips against ~350px on a phone),
  // and did so with no sign that it could: the only hint was a chip clipped
  // mid-word at the edge, which reads as a layout bug rather than an
  // invitation. Fade whichever edge still has chips beyond it.
  // A change to the chips themselves comes through chipCount, since that
  // leaves the container's own box alone and so fires no ResizeObserver.
  const chipCount = typeChips.length + sourceChips.length
  const { ref: filtersRef, className: filtersFade } = useScrollEdges('x', [chipCount, nav])

  // Sort order and column count are ways of looking at a pile, and below three
  // items there is no pile to look at — an empty board carried a toolbar for
  // nothing. Facets ignore the chips, so with no search their type counts are
  // the whole library. A search skips the check: narrowing to one match would
  // otherwise pull the controls out from under the typing.
  const libraryCount = Object.values(facets.types).reduce((n, c) => n + c, 0)
  const showDisplay = search !== '' || libraryCount >= 3

  const card = (it: UIItem) => (
    <ItemCard
      item={it}
      onDelete={deleteItem}
      onExpand={onExpand}
      spaces={spaces}
      onAddTo={addToSpace}
      onRemoveFrom={removeFromSpace}
    />
  )

  return (
    <div className="gallery-view">
      <PageHeader
        title={cat.label}
        // `total > 0` keeps the previous filter's count up while the next one
        // loads, alongside its cards, instead of blanking it for a round-trip.
        meta={ready || total > 0 ? `${total.toLocaleString()} item${total === 1 ? '' : 's'}` : null}
        actions={
          <>
            <div className={`search-box${searchFocus ? ' focus' : ''}`}>
              <Icon name="search" size={16} />
              <input
                aria-label="Search"
                value={search}
                placeholder="Search anything…"
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && search.trim() && total === 0 && ready) onAsk(search)
                }}
                onFocus={() => setSearchFocus(true)}
                onBlur={() => setSearchFocus(false)}
              />
            </div>
            {/* The rail's place for it, which a phone's tab bar has no room for. */}
            {nav === 'all' && (
              <Button
                className="declutter-way"
                onClick={() => {
                  setSearch('')
                  onDeclutter()
                }}
              >
                Declutter
              </Button>
            )}
          </>
        }
        filters={
          nav === 'all' && (typeChips.length > 0 || sourceChips.length > 0) ? (
            <div className={`gal-filters${filtersFade}`} ref={filtersRef}>
              <Chip on={galFilter.length === 0} onClick={() => setGalFilter([])}>
                All
              </Chip>
              {typeChips.map(c => (
                <Chip on={on(c.key)} key={c.key} onClick={() => toggle(c.key)}>
                  <span className="fc-ico">
                    <Icon name={c.glyph} size={13} />
                  </span>
                  {c.label}
                  <span className="fc-count meta">{c.count}</span>
                </Chip>
              ))}
              {sourceChips.length > 0 && <span className="filter-sep" />}
              {sourceChips.map(c => (
                <Chip on={on(c.key)} key={c.key} onClick={() => toggle(c.key)}>
                  {c.glyph ? (
                    <span className="fc-ico">
                      <Icon name={c.glyph} size={13} />
                    </span>
                  ) : (
                    <span className="fc-dot" style={{ background: c.dot }} />
                  )}
                  {c.label}
                  <span className="fc-count meta">{c.count}</span>
                </Chip>
              ))}
            </div>
          ) : undefined
        }
        display={
          showDisplay && (
            <>
              {/* Sort sits with the density toggle, not with the chips: both answer
            "how is this board presented", where a chip answers "what is on
            it". They share <Segmented> and its height, so the two read
            as one cluster opposite the filters.

            Unlike the density toggle, this stays visible on a phone — which
            column count you get matters less there than what order you are
            reading in. */}
              <Segmented
                label="Sort order"
                value={galSort}
                onChange={setGalSort}
                options={[
                  { value: 'newest', label: 'Newest', title: 'Newest first' },
                  { value: 'oldest', label: 'Oldest', title: 'Oldest first' },
                ]}
              />
              <Segmented
                label="Columns"
                className="view-toggle"
                value={view}
                onChange={setView}
                options={[
                  { value: 'grid4', label: <Icon name="grid4" size={16} />, title: '4 columns' },
                  { value: 'grid6', label: <Icon name="grid6" size={16} />, title: '6 columns' },
                  { value: 'grid8', label: <Icon name="grid8" size={16} />, title: '8 columns' },
                ]}
              />
            </>
          )
        }
      />

      {pendingTotal > 0 && <TaggingBar count={pendingTotal} eta={pendingEta} />}

      <div className="gal-scroll" ref={scrollRef}>
        {failed ? (
          <div className="empty" role="alert">
            <p>Couldn’t load your saves</p>
            <Button onClick={retry}>Try again</Button>
          </div>
        ) : total === 0 && ready && similar.length === 0 && !similarPending ? (
          <div className="empty">
            {/* Each empty names its cause and its way out. One message covered
                all three, and on Everything it read "No everything match this
                filter"; chips with no search said "Nothing added yet". */}
            {search ? (
              <>
                <p>Nothing matches “{search}”</p>
                <Button onClick={() => onAsk(search)}>Ask about “{search}”</Button>
              </>
            ) : galFilter.length > 0 ? (
              <>
                <p>Nothing matches these filters</p>
                <Button onClick={() => setGalFilter([])}>Show all</Button>
              </>
            ) : (
              <>
                <p>Nothing added yet</p>
                <Button onClick={onCapture}>Capture</Button>
              </>
            )}
          </div>
        ) : (
          <>
            {total > 0 && lead}
            {/* Nothing exact: the section heads the board, as the empty one would. */}
            {(total > 0 || !ready) && (
              <WindowedBoard
                items={slots}
                view={view}
                scroller={scrollRef}
                onWindow={onWindow}
                ready={ready}
                renderItem={card}
              />
            )}
            {similar.length > 0 && (
              <section className="similar">
                <SectionHeader>Similar in meaning</SectionHeader>
                <WindowedBoard items={similar} view={view} scroller={scrollRef} renderItem={card} />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
