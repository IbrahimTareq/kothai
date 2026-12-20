// One space's member notes, for Space.tsx: every page loaded up front, in
// membership order. Its own module because Space.tsx sits at its line budget.
import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { useItems, type ItemSource } from './useItems'
import { isPlaceholder } from './pager'
import type { Space, UIItem } from '../types'

export function useSpaceMembers(space: Space | null, board: boolean, notesRef?: MutableRefObject<ItemSource | null>) {
  // Self-fetch this space's members — enabled only once we know which
  // space to fetch (must be called unconditionally, before the
  // not-found guard in Space.tsx, per the rules of hooks).
  // Membership changes under this same query — a rule tag's backfill showed
  // none of its members until the space was reopened — so the count refetches.
  // Grid only: the canvas would unmount while they load and lose its view.
  const notes = useItems({ space: space?.id }, !!space, board ? undefined : space?.itemIds.length)
  // GET /items?space=X just filters by membership — it doesn't preserve
  // itemIds order (newest-added-first). Re-sort here so the board matches the
  // Spaces-grid cover tile, which resolves order from itemIds via withCovers.
  // Anything missing from itemIds (shouldn't normally happen) sorts last.
  // Memoized: the board's packing/window memos key off this array's identity,
  // so rebuilding it every render would re-pack and re-observe on every render.
  const collItems = useMemo(() => {
    const order = new Map((space?.itemIds ?? []).map((id, i) => [id, i]))
    return notes.slots
      .filter((s): s is UIItem => !isPlaceholder(s))
      .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
  }, [notes.slots, space?.itemIds])

  // Canvas trusts `items` as the full, authoritative membership list (see
  // reconcile in layout/canvas.ts) — mounting it against a partial page would
  // have it silently delete cards/lines for not-yet-loaded members and
  // autosave that damage. Only mount once every page has actually landed.
  const membersReady = notes.ready && notes.complete

  useEffect(() => {
    if (!notesRef) return
    notesRef.current = notes
    return () => {
      notesRef.current = null
    }
  }, [notesRef, notes])

  // Spaces are bounded (unlike Everything), so load every page up front
  // rather than fetching on scroll. The board still windows what it MOUNTS —
  // that's the shared layout — this just means it never renders a skeleton.
  // `ready` too: a refetch of the same total must reload every page after its first.
  useEffect(() => {
    if (notes.total > 0) notes.ensure(0, notes.total - 1)
  }, [notes.total, notes.ready])

  // Taken out here, before the server has said so. Kept until it is either gone
  // for good or back in the space, by an Undo or by hand: the pager goes on
  // hiding what it was told to remove, so a card put back was never seen again,
  // and the canvas then dropped its place and its lines and saved that.
  const takenOut = useRef(new Map<string, { item: UIItem; left: boolean }>())
  const takeOut = (id: string) => {
    const item = collItems.find(i => i.id === id)
    if (item) takenOut.current.set(id, { item, left: false })
    notes.removeLocal(id)
  }
  useEffect(() => {
    for (const [id, was] of takenOut.current) {
      if (!space?.itemIds.includes(id)) was.left = true
      else if (was.left) {
        takenOut.current.delete(id)
        notes.restoreLocal(was.item)
      }
    }
  }, [space?.itemIds])

  return { notes, collItems, membersReady, takeOut }
}
