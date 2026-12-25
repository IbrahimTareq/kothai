// What the open item view learns after it opened: a background job finishing,
// and an Instagram post's carousel slides. Moved out of App.tsx whole.
import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { API } from '../data/api'
import { isPlaceholder } from '../data/pager'
import type { ItemSource } from '../data/useItems'
import { sourceGlyph } from '../domain/source'
import type { UIItem } from '../types'

// Hands back the id of the item whose slides are in flight, if any.
export function useExpandedSync(
  expanded: UIItem | null,
  setExpanded: Dispatch<SetStateAction<UIItem | null>>,
  notes: ItemSource,
  spaceNotesRef: MutableRefObject<ItemSource | null>,
  nav: string,
  patchItem: (id: string, patch: Partial<UIItem>) => void,
): string | null {
  const [slidesLoading, setSlidesLoading] = useState<string | null>(null)
  const askedSlides = useRef(new Set<string>()) // ids already checked for carousel slides this session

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
  //
  // The board's similar cards come last: a board not on screen stops polling,
  // and its copy, checked first, kept a space item's spinner going.
  useEffect(() => {
    if (!expanded?.pending) return
    const sync = () => {
      const fresh =
        (notes.slots.find(s => !isPlaceholder(s) && s.id === expanded.id) as UIItem | undefined) ??
        (spaceNotesRef.current?.slots.find(s => !isPlaceholder(s) && s.id === expanded.id) as UIItem | undefined) ??
        notes.similar.find(s => s.id === expanded.id)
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

  // A source of an answer is the item as a chat quoted it, with no finds: opened
  // from a citation of a place, its card listed no places.
  const quoted = expanded && !expanded.found ? expanded.id : null
  useEffect(() => {
    if (quoted)
      API.item(quoted).then(
        it => patchItem(it.id, { found: it.found ?? [] }),
        () => {},
      )
  }, [quoted])

  return slidesLoading
}
