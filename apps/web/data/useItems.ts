// React wrapper around ItemPager: owns fetching, query resets, delta
// polling while enrichment lands server-side, and (later) thumbnail
// prioritization. All list state for note-grid views flows through here.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiRequestError } from '@kothai/api'
import { API, mapItem } from './api'
import { ItemPager, PAGE } from './pager'
import type { Slot } from './pager'
import { matchesLocal, type PagerQuery } from '../domain/boardQuery'
import type { UIItem } from '../types'

const SEARCH_DEBOUNCE_MS = 150

export interface ItemSource {
  slots: Slot[]
  total: number
  facets: { types: Record<string, number>; sources: Record<string, number> }
  ready: boolean
  /** The current query's first page could not be loaded. The poll keeps trying;
   *  `retry` asks now. */
  failed: boolean
  retry: () => void
  /** Every item the query matches is loaded. */
  complete: boolean
  /** What a search found by meaning and not by its words, best first: none
   *  until the exact list is all loaded and its own answer is in, and none that
   *  is in it. The last search's stay while the next one's first page loads. */
  similar: UIItem[]
  /** The similar request is still out: with nothing exact, the board cannot yet
   *  say that nothing matches. */
  similarPending: boolean
  /** Notes still waiting for their labelling pass, and how long the rate so
   *  far says that will take (null until there is a rate). */
  pendingTotal: number
  pendingEta: number | null
  ensure: (firstIndex: number, lastIndex: number) => void
  insertLocal: (item: UIItem) => void
  removeLocal: (id: string) => void
  deleteLanded: (id: string) => void
  restoreLocal: (item: UIItem) => void
  patchLocal: (id: string, patch: Partial<UIItem>) => void
  refreshCounts: () => void
}

// `members` is for results that change server-side under an unchanged query —
// a space's membership. A new count refetches; undefined holds off until the
// caller can take a refetch again.
export function useItems(query: PagerQuery, enabled = true, members?: number): ItemSource {
  const pager = useRef(new ItemPager())
  // Ids already pinged this session — avoids re-sending a priority hint for
  // a note the user has already scrolled past once (server-side promote is
  // a no-op once it's fetched or no longer queued, but there's no reason to
  // keep asking). Not query-scoped: a thumbless id means the same thing
  // (still unfetched) no matter which filtered view it was seen from.
  const sentPriority = useRef(new Set<string>())
  const priorityTimer = useRef<number | undefined>(undefined)
  // ensure() is called imperatively from scroll handlers, not from an
  // effect, so its debounced priorityTimer has no natural useEffect cleanup
  // to hook into. This ref-guard is the minimal fix: it stops the debounced
  // callback from firing API.prioritize after unmount, without restructuring
  // ensure's imperative-call design.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [, bump] = useState(0)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [similar, setSimilar] = useState<UIItem[]>([])
  const [similarPending, setSimilarPending] = useState(false)
  // Its last request failed: whatever asks for the first page again asks for it too.
  const similarLost = useRef(false)
  const rerender = () => bump(v => v + 1)
  // Serialize the query so effect deps compare by value, and debounce q.
  const [live, setLive] = useState(query)
  const key = JSON.stringify(live)
  useEffect(() => {
    if (JSON.stringify(query) === key) return
    const id = window.setTimeout(() => setLive(query), query.q !== live.q ? SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(id)
  })

  // The furthest slot the view has asked for. A jump far down is loaded a page
  // at a time from where the run ends, until it gets there or the view moves.
  const wanted = useRef(0)
  const fetchPage = (cursor?: string, limit = PAGE) => {
    const gen = pager.current.generation
    const req = pager.current.requestCounts()
    pager.current.loading = true
    API.items({
      ...(JSON.parse(key) as PagerQuery),
      exclude: pager.current.excluded().join(',') || undefined,
      cursor,
      limit,
    })
      .then(p => {
        if (!pager.current.applyPage(p, gen, req)) return
        // How far down the old list was scrolled says nothing about this one.
        if (p.first) wanted.current = 0
        setReady(true)
        setFailed(false)
        rerender()
        fetchMore()
      })
      .catch(e => {
        // A superseded query's failure says nothing about the current one's page.
        if (gen !== pager.current.generation) return
        pager.current.loading = false // the next poll retries, or a scroll before it
        if (e instanceof ApiRequestError && e.code === 'bad_cursor') return libraryReplaced()
        // Only a first page: nothing on screen answers the query without it, and a
        // blank board read as an empty library. A later page has cards above it.
        if (pager.current.replacing) setFailed(true)
      })
  }
  // Restored or wiped from another tab or device. Every open view holds the
  // library that has gone, spaces and their canvases too, and a canvas would save
  // its old layout over the restored one. A reload drops all of it at once.
  const libraryReplaced = () => window.location.reload()
  const fetchMore = () => {
    const ask = pager.current.need(wanted.current)
    if (ask) fetchPage(ask.cursor, ask.limit)
  }

  // Read at call time: App calls refreshCounts once a delete lands, from a
  // closure that may predate a search typed meanwhile.
  const liveKey = useRef(key)
  liveKey.current = key
  // One item is the smallest page the server will send; only its counts are used.
  const refreshCounts = () => {
    const req = pager.current.requestCounts()
    const exclude = pager.current.excluded().join(',') || undefined
    API.items({ ...(JSON.parse(liveKey.current) as PagerQuery), exclude, limit: 1 })
      .then(p => {
        if (p.first && pager.current.applyCounts(p.first, req)) rerender()
      })
      .catch(() => {}) // counts stay stale until the next add, remove or page
  }

  // The old results stay on screen until the new query's first page lands
  // (see beginQuery in pager.ts), but `ready` still drops: it means "these
  // slots are the CURRENT query's", and Spaces' canvas relies on that to know
  // every member has loaded before it reconciles and autosaves.
  // Its own request, sent with the first page: it embeds the search, and the
  // exact list must not wait on that (spec §4).
  const askSimilar = () => {
    const gen = pager.current.generation
    const { q, type, source, space } = JSON.parse(key) as PagerQuery
    similarLost.current = false
    setSimilarPending(!!q?.trim())
    if (!q?.trim()) return setSimilar([])
    API.similar({ q, type, source, space, exclude: pager.current.excluded().join(',') || undefined })
      .then(items => gen === pager.current.generation && setSimilar(items))
      // The section is absent, as when nothing is similar, until the board's
      // next first-page retry asks again.
      .catch(() => {
        if (gen !== pager.current.generation) return
        similarLost.current = true
        setSimilar([])
      })
      .finally(() => gen === pager.current.generation && setSimilarPending(false))
  }
  const restart = () => {
    pager.current.beginQuery()
    wanted.current = 0
    setReady(false)
    fetchPage()
    askSimilar()
  }
  const retrySimilar = () => {
    if (similarLost.current) askSimilar()
  }
  useEffect(() => {
    if (enabled) restart()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])
  const seenMembers = useRef(members)
  useEffect(() => {
    if (members === undefined || members === seenMembers.current) return
    if (seenMembers.current !== undefined && enabled) restart()
    seenMembers.current = members
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members])

  // Poll "what changed since" instead of refetching whole loaded pages
  // on a timer. See pollDelay for why it never stops and how fast it runs.
  const [tickCount, setTickCount] = useState(0)
  // Notes the user just captured and is watching enrich on screen. A dep so a
  // fresh capture re-arms the timer at the fast rate: the server finishes a
  // fresh save in a second or two, so waiting out a slow tick to show its real
  // title/thumbnail reads as "nothing happened, reload the page".
  const hot = pager.current.watchingCount(Date.now()) > 0
  useEffect(() => {
    if (!enabled) return
    const delay = pager.current.pollDelay(Date.now())
    const id = window.setTimeout(async () => {
      const gen = pager.current.generation
      try {
        // No first page yet: there is nothing to ask for changes to. One that
        // failed is asked for again here, because nothing else would: the board
        // stayed blank, or kept the last filter's cards, until a reload.
        if (pager.current.replacing) {
          if (!pager.current.loading) {
            fetchPage()
            retrySimilar()
          }
        } else {
          const req = pager.current.requestCounts()
          const d = await API.changes(pager.current.since)
          if (d.resync) libraryReplaced()
          // Asked for one query and answered after another began: its first page
          // carries all of this and starts from later.
          else if (gen === pager.current.generation) {
            const items = d.items.map(mapItem)
            pager.current.applyDelta({ ...d, items }, JSON.parse(key), Date.now(), req)
            // A similar card is a copy the pager does not hold: an edit or a
            // delete from elsewhere reaches it only here.
            if (items.length || d.deleted.length) {
              const fresh = new Map(items.map(i => [i.id, i]))
              setSimilar(s => s.filter(i => !d.deleted.includes(i.id)).map(i => fresh.get(i.id) ?? i))
            }
            pager.current.since = d.cursor
            // Enrichment can turn a fresh link into a video, and another device
            // can add or delete, so any change can move a chip's count.
            if (d.items.length || d.deleted.length) refreshCounts()
            rerender()
          }
          // A later page that failed. A space asks for all of its pages once, so
          // without this it never got the rest, and its canvas never opened.
          fetchMore()
        }
      } catch {
        /* next tick retries */
      }
      // Bump a plain counter so the dependency array's value changes every
      // tick, forcing the effect to re-arm — a boolean (or a rev number that
      // could plateau) that stays constant across renders would never
      // retrigger it.
      setTickCount(v => v + 1)
    }, delay)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, hot, key, ready, tickCount])

  // Shown as exact, or held for an Undo. A similar card deleted changes no slot,
  // so what is held is a dependency of its own.
  const held = pager.current.excluded()
  const hidden = new Set([...pager.current.slots().map(s => s.id), ...held])
  return useMemo(
    () => ({
      slots: pager.current.slots(),
      total: pager.current.total,
      facets: pager.current.facets,
      ready,
      failed,
      // The message goes while it asks, so a second failure is seen to be one.
      retry: () => {
        if (pager.current.loading) return
        setFailed(false)
        fetchPage()
        retrySimilar()
      },
      complete: pager.current.complete,
      // The last search's stay up with its cards until the first page lands
      // (beginQuery), then wait for their own answer: blanked on each keystroke,
      // a search found only by meaning flickered as it was typed.
      similar:
        pager.current.replacing || (pager.current.complete && !similarPending)
          ? similar.filter(i => !hidden.has(i.id))
          : [],
      similarPending,
      pendingTotal: pager.current.pendingTotal,
      pendingEta: pager.current.pendingEta(Date.now()),
      ensure: (first: number, last: number) => {
        // One page of lookahead beyond the visible window.
        wanted.current = last + PAGE
        fetchMore()
        // Debounced viewport-priority ping: wait for scrolling to settle
        // before telling the server which thumbless Instagram notes are
        // actually on screen, rather than firing one per scroll tick.
        clearTimeout(priorityTimer.current)
        priorityTimer.current = window.setTimeout(() => {
          if (!mounted.current) return
          const ids = pager.current.thumbless(first, last).filter(id => !sentPriority.current.has(id))
          if (!ids.length) return
          ids.forEach(id => {
            sentPriority.current.add(id)
          })
          // A dropped hint only means those items keep their place in line.
          API.prioritizeJobs(ids).catch(() => {})
        }, 500)
      },
      insertLocal: (item: UIItem) => {
        if (!matchesLocal(item, JSON.parse(key))) return
        pager.current.insertLocal(item, JSON.parse(key).sort === 'oldest')
        // A fresh save lands with heuristic metadata only; watch it so the
        // delta poll runs hot until the server's enrichment pass replaces it.
        // The TTL just bounds the fast cadence — an item still pending after
        // it lapses falls back to the normal poll rather than stopping.
        if (item.pending) pager.current.watch([item.id], Date.now(), 90_000)
        rerender()
      },
      removeLocal: (id: string) => {
        pager.current.removeLocal(id)
        rerender()
      },
      deleteLanded: (id: string) => {
        pager.current.deleteLanded(id)
        // Until then pager.excluded() hides it, and Undo brings it back.
        setSimilar(s => s.filter(i => i.id !== id))
      },
      restoreLocal: (item: UIItem) => {
        pager.current.restoreLocal(item, JSON.parse(key))
        rerender()
      },
      patchLocal: (id: string, patch: Partial<UIItem>) => {
        pager.current.patchLocal(id, patch)
        // The item view opens the card it is handed, and saves its next edit
        // from it: a stale similar card's next tag edit erased the last one.
        setSimilar(s => s.map(i => (i.id === id ? { ...i, ...patch } : i)))
        rerender()
      },
      refreshCounts,
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }),
    // facets too: a refreshCounts answer changes the counts and no slot, and
    // without it the chips kept the counts from before. pendingTotal too: a
    // poll can change the count and no slot, and the bar would keep the old
    // one. tickCount too: during a stall no count moves, so the ETA froze
    // instead of stretching with each poll.
    [
      pager.current.slots(),
      pager.current.facets,
      pager.current.pendingTotal,
      ready,
      failed,
      key,
      tickCount,
      similar,
      similarPending,
      held.join(),
    ],
  )
}
