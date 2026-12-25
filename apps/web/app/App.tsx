// App.tsx — Kothai shell: capture console, reactor states, gallery, ask thread.
import { useState, useEffect, useRef } from 'react'
import { Icon, CAT } from '../components/icons'
import { API } from '../data/api'
import { useItems, type ItemSource } from '../data/useItems'
import { boardQuery } from '../domain/boardQuery'
import { useSpaces } from '../data/useSpaces'
import { useStatusPoll } from '../data/useStatusPoll'
import { useItemWrites } from './useItemWrites'
import { useDropAndPaste } from './useDropAndPaste'
import { useChat } from '../data/useChat'
import { useDeclutter } from '../data/useDeclutter'
import { isPlaceholder } from '../data/pager'
import { ExpandedView } from '../views/Expanded'
import { SettingsView } from '../views/Settings'
import { FirstRun } from '../views/FirstRun'
import { CaptureModal } from '../components/Capture'
import { pathToRoute, routeToPath, chatPath, passageOf, boardOf, boardSearch } from './router'
import { applyTheme } from './theme'
import { SOURCE_BY_KEY, sourceGlyph } from '../domain/source'
import { CoreView } from '../views/Core'
import { GalleryView } from '../views/Gallery'
import { SpacesView } from '../views/Spaces'
import { SpaceView } from '../views/Space'
import { DeclutterView } from '../views/Declutter'
import type { Citation, UIItem, ViewMode } from '../types'
import { Rail } from '../components/Rail'
import { BackupBanner, UpgradeBanner } from '../components/UpgradeBanner'

// The type ids the board understands, taken from the icon catalogue so the two
// cannot drift. boardQuery takes it as an argument rather than importing
// icons.tsx, which carries JSX and would make that module untestable.
const KNOWN_TYPES = new Set(Object.keys(CAT))
const boardAt = () => boardOf(location.search, k => KNOWN_TYPES.has(k) || Boolean(SOURCE_BY_KEY[k]))

export default function App() {
  const { llmOff, llmWarming, upgradeNeeded, keywordOnly, backupFailure, unreachable, needsSetup, setNeedsSetup } =
    useStatusPoll()
  const {
    spaces,
    createSpace,
    renameSpace,
    describeSpace,
    saveCanvas,
    editSpaceTags,
    deleteSpace,
    moveSpace,
    addToSpace,
    removeFromSpace,
  } = useSpaces()
  const [expanded, setExpanded] = useState<UIItem | null>(null)
  // id of the item whose Instagram carousel slides are in flight, if any
  const [slidesLoading, setSlidesLoading] = useState<string | null>(null)
  // nav/mode are the two-part app location; seed them from the URL so deep links
  // and refreshes land on the right screen.
  const initialRoute = pathToRoute(typeof location !== 'undefined' ? location.pathname : '/')
  const [nav, setNav] = useState<string>(initialRoute.nav)
  // The passage an Ask citation opened, with the item it is in: kept by id, so
  // a swipe to the next item leaves it behind. Opening a tile clears it.
  // Read here, not in the landing effect: the address is rewritten before it.
  const [cited, setCited] = useState<{ item: string; passage: Citation } | null>(() => {
    const passage = typeof location === 'undefined' ? null : passageOf(location.search)
    return initialRoute.item && passage !== null
      ? { item: initialRoute.item, passage: { id: passage, text: null } }
      : null
  })
  // After nav: useChat reloads the saved-conversation list on entering Ask.
  const chat = useChat(nav)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [view, setView] = useState<ViewMode>('grid4')
  // Search, chips and order are part of where you are, so they live in the URL too.
  const [search, setSearch] = useState(() => boardAt().q)
  const [searchFocus, setSearchFocus] = useState(false)
  // Everything-page filters, multi-select. Chip keys are mixed (types and
  // sources) and split apart below; an empty set is "All".
  const [galFilter, setGalFilter] = useState<string[]>(() => boardAt().filter)
  // Board order: by the date on the tile, newest or oldest first.
  const [galSort, setGalSort] = useState<'newest' | 'oldest'>(() => boardAt().sort)
  // Drives the capture button's "Added" state after a successful save.
  const [captured, setCaptured] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof localStorage !== 'undefined' && localStorage.getItem('kothai-theme') === 'light' ? 'light' : 'dark',
  )
  const coreRef = useRef<HTMLDivElement>(null)
  const beforeSettings = useRef<string>('all') // view to restore when settings toggles off
  const pushedItem = useRef(false) // true while the open item owns a history entry we can pop
  const askedSlides = useRef(new Set<string>()) // ids already checked for carousel slides this session
  const capturedTimer = useRef<number | undefined>(undefined)
  // SpaceView's own useItems pager, when a Space is open — deleteItem/
  // updateItem below reach into it too, since ExpandedView (an App-level
  // modal) can trigger edits/deletes while a Space is open, and that pager
  // is a separate instance from the Everything board's.
  const spaceNotesRef = useRef<ItemSource | null>(null)

  useEffect(() => {
    applyTheme(document, theme)
    try {
      localStorage.setItem('kothai-theme', theme)
    } catch {
      /* ignore */
    }
  }, [theme])

  // nav + chips → the server query for the Everything board. The rules (OR
  // within a facet, AND across them; the note→text rename) live in domain/boardQuery.ts, where they are
  // covered by test/client/board-query.test.ts.
  const { query: boardQ, active: galleryActive } = boardQuery(nav, galFilter, search, galSort, KNOWN_TYPES, k =>
    Boolean(SOURCE_BY_KEY[k]),
  )
  const notes = useItems(boardQ, galleryActive)
  const declutter = useDeclutter(nav === 'declutter')
  const openPassage = cited && cited.item === expanded?.id ? cited.passage : null
  useEffect(() => {
    // Rewritten from state, so `?passage=` is too: the jump that set it also
    // changed the board, and the rewrite dropped it from the address.
    const board = galleryActive ? { q: search, filter: galFilter, sort: galSort } : { q: '', filter: [], sort: '' }
    const url = location.pathname + boardSearch({ ...board, passage: openPassage?.id ?? null })
    if (url !== location.pathname + location.search) history.replaceState(null, '', url)
  }, [search, galFilter, galSort, galleryActive, nav, openPassage, expanded?.id])
  // An edit, and a delete undone, have to reach the pile's own cards as well as the board's.
  const source: ItemSource = {
    ...notes,
    patchLocal: (id, p) => {
      notes.patchLocal(id, p)
      declutter.patch(id, p)
    },
    restoreLocal: item => {
      notes.restoreLocal(item)
      declutter.restore(item.id)
    },
  }
  const writes = useItemWrites(source, spaceNotesRef, nav + JSON.stringify(boardQ), expanded, setExpanded)
  const { remove: deleteItem, update: updateItem, retag: retagItem, patch: patchItem } = writes
  // Keep the open detail modal in sync with background completions (e.g.
  // Re-tag) that land via the pager's delta poll: ExpandedView reads from
  // this standalone `expanded` snapshot, not live pager data, so without
  // this nothing would ever clear its `pending` state or show the item's
  // fresh tags once the server-side job finishes. Checks both pagers the
  // same way deleteItem/updateItem/retagItem already dual-write to them.
  // The interval (rather than relying solely on the effect's deps) is a
  // safety net for the Space-pager case: SpaceView owns its own
  // useItems poll and re-renders itself, not App, so App has no other way
  // to notice that pager's update.
  useEffect(() => {
    if (!expanded?.pending) return
    const sync = () => {
      const fresh =
        (notes.slots.find(s => !isPlaceholder(s) && s.id === expanded.id) as UIItem | undefined) ??
        notes.similar.find(s => s.id === expanded.id) ??
        (spaceNotesRef.current?.slots.find(s => !isPlaceholder(s) && s.id === expanded.id) as UIItem | undefined)
      if (fresh && !fresh.pending) setExpanded(fresh)
      // No board polls for a pile, so a re-tag there kept its spinner until closed.
      if (nav === 'declutter')
        API.item(expanded.id).then(
          it => !it.pending && patchItem(it.id, it),
          () => {},
        )
    }
    sync()
    const id = window.setInterval(sync, 2000)
    return () => clearInterval(id)
  }, [expanded, notes.slots, notes.similar])
  // Tells Declutter when it was last looked at. A lost one only means it may be offered sooner.
  useEffect(() => {
    if (expanded) API.markOpened(expanded.id).catch(() => {})
  }, [expanded?.id])
  // Carousel slides are fetched the first time an Instagram post is actually
  // opened — never swept in bulk (see handleItemSlides on the server). The single
  // thumbnail keeps showing until they land, so the view never blanks; a post
  // that turns out to be one image comes back unchanged and is never asked
  // about again this session.
  useEffect(() => {
    const it = expanded
    if (!it || it.slides || sourceGlyph(it) !== 'instagram') return
    if (askedSlides.current.has(it.id)) return
    askedSlides.current.add(it.id)
    let stop = false
    // The fetch can run for several seconds on a big sidecar, so the id being
    // waited on is state, not a ref: ExpandedView shows a "Loading slides"
    // affordance over the still-single thumbnail while it is set.
    setSlidesLoading(it.id)
    API.loadSlides(it.id)
      .then(fresh => {
        if (stop || !fresh.slides?.length) return
        patchItem(fresh.id, { slides: fresh.slides })
      })
      .catch(() => {
        askedSlides.current.delete(it.id)
      })
      .finally(() => setSlidesLoading(cur => (cur === it.id ? null : cur)))
    return () => {
      stop = true
    }
  }, [expanded?.id])

  // Long enough to read the swap and see it settle, short enough that the
  // button is back to "Capture" before anyone reaches for it again.
  const flashCaptured = () => {
    clearTimeout(capturedTimer.current)
    setCaptured(true)
    writes.say('Added')
    capturedTimer.current = window.setTimeout(() => setCaptured(false), 1900)
  }
  useEffect(() => () => clearTimeout(capturedTimer.current), [])

  // Store: persist a captured item. Called by the capture modal; resolves to
  // null on success (the modal closes; a new save flashes "Added", a link saved
  // before is said in the bar) or to the failure message, which the modal shows inline over the still-filled
  // input — the one place the user can actually retry from.
  const saveCapture = async (raw: string | File): Promise<string | null> => {
    try {
      if (!(await writes.save(raw))) flashCaptured()
      return null
    } catch (e) {
      return (e as Error).message || 'Could not save that.'
    }
  }
  // One after another, so cards land in order. No form stays open, so a failure goes to the bar.
  const dropping = useDropAndPaste(async files => {
    for (const f of files) await saveCapture(f).then(err => err && writes.fail(err))
  })

  // ---- spaces (Spaces) ----------------------------------------------
  // Central navigation: update state and push a matching URL so the back/forward
  // buttons and shareable links work.
  const navigate = (next: string) => {
    if (!next.startsWith('settings')) beforeSettings.current = next
    // The chips belong to the page they were set on.
    if (next !== nav) setGalFilter([])
    setNav(next)
    setExpanded(null)
    const path = routeToPath(next)
    if (location.pathname !== path) history.pushState(null, '', path)
  }

  // Expanding a tile is a location change too: /item/<id> hangs off whatever
  // board it was opened from, so the URL is shareable, a refresh reopens the
  // same item, and Back closes the overlay onto the view underneath.
  const openExpanded = (item: UIItem) => {
    setExpanded(item)
    setCited(null)
    const path = routeToPath(nav, item.id)
    if (location.pathname === path) return
    // Replace rather than stack when one overlay opens another (canvas → item),
    // so a single Back always returns to the board.
    if (pathToRoute(location.pathname).item) history.replaceState(null, '', path)
    else {
      history.pushState(null, '', path)
      pushedItem.current = true
    }
  }
  // Undo our own pushState when we made one — that fires popstate, which clears
  // `expanded`. A cold deep link has no entry to pop, so rewrite in place
  // instead of sending the user back off the app.
  const closeExpanded = () => {
    if (pushedItem.current) return history.back()
    setExpanded(null)
    const path = routeToPath(nav)
    if (location.pathname !== path) history.replaceState(null, '', path)
  }
  // Resolve an id straight from the server: back/forward into an item and a
  // cold deep link both arrive with no card in hand. A deleted id just drops
  // back to the board underneath.
  const showItemById = (id: string, nextNav: string) => {
    API.item(id)
      .then(setExpanded)
      .catch(() => {
        setExpanded(null)
        history.replaceState(null, '', routeToPath(nextNav))
      })
  }
  // Swipe-navigate between items inside the expanded overlay, on whatever
  // board it was opened from. Only ever steps into an already-loaded
  // neighbour — never fetches, never skips over an unloaded placeholder to
  // find one further out. The windowed board loads a whole page (120 items)
  // at once, so a visible item's immediate neighbour is almost always in the
  // same page and this just works; the rare miss (right at a page boundary)
  // is a no-op, not a wrong answer — skipping ahead to the next LOADED item
  // regardless of distance would silently jump the reader past everything in
  // between, which is worse than the swipe doing nothing.
  const navExpanded = (dir: -1 | 1) => {
    if (!expanded) return
    const board = nav.startsWith('space:') ? (spaceNotesRef.current?.slots ?? []) : notes.slots
    const slots = nav === 'declutter' ? (declutter.pile?.items ?? []) : board
    const idx = slots.findIndex(s => !isPlaceholder(s) && s.id === expanded.id)
    if (idx < 0) return
    const neighbor = slots[idx + dir]
    if (!neighbor || isPlaceholder(neighbor)) return
    setExpanded(neighbor)
    const path = routeToPath(nav, neighbor.id)
    if (location.pathname !== path) history.replaceState(null, '', path)
  }
  // Settings acts as a toggle: opening remembers where we were, closing returns
  // there. From one of its pages it goes up to the index first.
  const toggleSettings = () => {
    navigate(nav === 'settings' ? beforeSettings.current : 'settings')
    setSearch('')
  }
  // Mirror browser back/forward into state, and normalize any odd landing URL.
  useEffect(() => {
    const canonical = initialRoute.chat ? chatPath(initialRoute.chat) : routeToPath(initialRoute.nav, initialRoute.item)
    if (canonical !== location.pathname) history.replaceState(null, '', canonical)
    if (initialRoute.item) showItemById(initialRoute.item, initialRoute.nav)
    // A cold deep link to /ask/<id> arrives with no chat in hand, same as an
    // item deep link does.
    if (initialRoute.chat) chat.showChat(initialRoute.chat)
    const onPop = () => {
      const r = pathToRoute(location.pathname)
      pushedItem.current = false
      setNav(r.nav)
      const board = boardAt()
      setSearch(board.q)
      setGalFilter(board.filter)
      setGalSort(board.sort)
      if (r.item) showItemById(r.item, r.nav)
      else setExpanded(null)
      const at = passageOf(location.search)
      setCited(r.item && at !== null ? { item: r.item, passage: { id: at, text: null } } : null)
      // Back and forward move through conversations too: into one loads it,
      // out of one empties the thread.
      if (r.nav === 'core') {
        if (r.chat) {
          if (r.chat !== chat.chatIdRef.current) chat.showChat(r.chat)
        } else chat.clearChat()
      }
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Jumping from an Ask citation opens the cited note itself, on its own
  // board: navigate() alone only switched boards and dropped the item, so the
  // click landed on a grid with nothing expanded. Can't reuse navigate() +
  // openExpanded() here — openExpanded reads `nav` from the render closure,
  // which is still the Ask view at this point — so push the combined path.
  // A citation's number opens its passage (`passage`); a source's tile, none.
  const jumpTo = (item: UIItem, passage: Citation | null) => {
    beforeSettings.current = item.type
    setNav(item.type)
    setGalFilter([])
    setExpanded(item)
    setCited(passage === null ? null : { item: item.id, passage })
    const path = routeToPath(item.type, item.id) + (passage === null ? '' : `?passage=${passage.id}`)
    if (location.pathname + location.search === path) return
    history.pushState(null, '', path)
    pushedItem.current = true
  }

  // The Ask tab is a way back to the Ask page, not just a no-op once you are on
  // it: clicking it from inside a conversation returns to the blank composer
  // and the history list. The conversation is saved, so nothing is lost.
  const goAsk = () => {
    if (nav === 'core') {
      chat.newChat()
      return
    }
    navigate('core')
    chat.focusComposer()
  }

  // Inside a space `nav` is `space:<id>`, which is in none of these — so the
  // bar marked no tab at all and the one screen you can get lost on was the
  // one that never said where you were. A space IS the Spaces destination.
  const navTab = nav.startsWith('space:') ? 'spaces' : nav.split(':')[0]

  // Hold the app behind the first-run gate: a brief splash until we know the
  // configured state, then first run on a fresh install.
  if (needsSetup === null)
    return (
      <div className="app app-splash" role="status">
        <span>{unreachable ? 'Can’t reach the server. Trying again…' : 'Starting…'}</span>
      </div>
    )
  if (needsSetup) return <FirstRun onSave={saveCapture} onDone={() => setNeedsSetup(false)} />

  return (
    <div className="app">
      <header className="topbar">
        <UpgradeBanner upgradeNeeded={upgradeNeeded} onConnect={() => navigate('settings:ai')} />
        <BackupBanner failure={backupFailure} onOpen={() => navigate('settings:backups')} />
      </header>

      <div className="body">
        <Rail {...{ nav, navTab, theme, setTheme, navigate, setSearch, goAsk, toggleSettings }} />

        <main className="main" key={nav}>
          {nav === 'core' ? (
            <CoreView
              {...chat}
              {...{
                coreRef,
                jumpTo,
                llmOff,
                keywordOnly,
                warming: llmWarming,
                submit: chat.sendQuestion,
                connectAi: () => navigate('settings:ai'),
              }}
            />
          ) : navTab === 'settings' ? (
            <SettingsView {...{ nav, navigate, theme, setTheme }} />
          ) : nav === 'spaces' ? (
            <SpacesView {...{ spaces, createSpace, navigate }} />
          ) : nav === 'declutter' ? (
            <DeclutterView {...declutter} onExpand={openExpanded} onAll={() => navigate('all')} />
          ) : nav.startsWith('space:') ? (
            // Keyed: a reused pager would show the last Space's cards under this one's name.
            <SpaceView
              key={nav}
              {...{
                space: spaces.find(c => c.id === nav.slice(6)) || null,
                view,
                setView,
                onExpand: openExpanded,
                spaces,
                addToSpace,
                removeFromSpace,
                offer: writes.offer,
                renameSpace,
                describeSpace,
                editSpaceTags,
                saveCanvas,
                deleteSpace,
                createSpace,
                moveSpace,
                navigate,
                notesRef: spaceNotesRef,
              }}
            />
          ) : (
            <GalleryView
              {...{
                nav,
                view,
                setView,
                search,
                setSearch,
                searchFocus,
                setSearchFocus,
                deleteItem,
                slots: notes.slots,
                similar: notes.similar,
                similarPending: notes.similarPending,
                total: notes.total,
                ready: notes.ready,
                failed: notes.failed,
                retry: notes.retry,
                pendingTotal: notes.pendingTotal,
                pendingEta: notes.pendingEta,
                onWindow: notes.ensure,
                galFilter,
                setGalFilter,
                onCapture: () => setCaptureOpen(true),
                onAsk: (q: string) => {
                  navigate('core')
                  chat.askFresh(q)
                },
                onDeclutter: () => navigate('declutter'),
                galSort,
                setGalSort,
                facets: notes.facets,
                onExpand: openExpanded,
                spaces,
                addToSpace,
                removeFromSpace,
              }}
            />
          )}
        </main>
      </div>

      {/* Capture is a global action, so the button is app-level rather than the
          gallery's: on phones it sits in the middle of the tab bar (see
          foundation/responsive.css), on a tablet at the head of the rail, and has to be there on every page, not
          only Everything.
          Confirmation lives in the button itself rather than a toast: the
          click happened here, so this is where the answer belongs. Both icon
          and label are rendered at once and cross-faded so the pill never
          resizes mid-transition; `saved` drives the whole sequence. */}
      <button className={`fab${captured ? ' saved' : ''}`} aria-label="Capture" onClick={() => setCaptureOpen(true)}>
        <span className="fab-ico">
          <Icon name="plus" size={18} />
          <Icon name="check" size={18} />
        </span>
        <span className="fab-label">
          <span>Capture</span>
          <span>Added</span>
        </span>
      </button>

      {writes.bar}
      {dropping && <div className="drop-overlay">Drop to save</div>}
      {expanded && (
        <ExpandedView
          item={expanded}
          onClose={closeExpanded}
          onDelete={item => {
            declutter.drop(item.id)
            deleteItem(item)
          }}
          onUpdate={updateItem}
          onRetag={retagItem}
          spaces={spaces}
          onAddTo={addToSpace}
          onRemoveFrom={removeFromSpace}
          onNav={navExpanded}
          slidesLoading={slidesLoading === expanded.id}
          passage={openPassage}
        />
      )}

      {captureOpen && <CaptureModal onClose={() => setCaptureOpen(false)} onSave={saveCapture} />}
    </div>
  )
}
