// ItemPager — the one client-side data source for lists of items. Holds the top
// of the server's list, an unbroken run that grows a page at a time; everything
// below it renders as placeholder slots the board shows as skeleton cards. Pure
// module: fetching and polling live in useItems.ts.
//
// It used to hold pages by offset, wherever the scrollbar went. Offsets move
// when anything is saved, imported or deleted elsewhere, and a card then showed
// on both sides of a page edge, or on neither. A page now starts after the last
// item of the one before it, so nothing can shift it; the price is that a jump
// far down the list fills in from the top.
import type { Facets } from '@kothai/api'
import type { UIItem } from '../types'
import { SOURCE_BY_KEY } from '../domain/source.ts'
import { matchesLocal, type PagerQuery } from '../domain/boardQuery.ts'

export const PAGE = 120
const MAX_PAGE = 500 // the most the server gives at once

export interface Placeholder {
  id: string
  ph: true
}
export type Slot = UIItem | Placeholder
export function isPlaceholder(s: Slot): s is Placeholder {
  return (s as Placeholder).ph === true
}

export interface Counts {
  total: number
  facets: Facets
  pending: number
  since: string
}
export interface ItemsPage {
  items: UIItem[]
  next: string | null
  first?: Counts
}
interface ItemsDelta {
  items: UIItem[]
  deleted: string[]
  pending: number
}

export class ItemPager {
  facets: Facets = { types: {}, sources: {} }
  pendingTotal = 0
  // Where the next "what changed" starts: from the first page, then moved on by
  // applyDelta's caller.
  since = ''
  // A page is on its way. Each starts where the last one ended, so there is
  // never a second to ask for meanwhile.
  loading = false
  private items: UIItem[] = []
  private known = new Set<string>()
  private left = new Set<string>() // were in `items`, so belong before its end
  private next: string | null = null
  // The date the next page starts after. Not the last card's: that one may have
  // been deleted since, and an import dated between the two was then in neither
  // the run nor the next page.
  private end = 0
  // Changes to items past the end, heard of while a page was on its way. That
  // page may have been read before them, and the next one starts after it.
  // Also those dated as the end is: the next page tells which side they are on.
  private missed = new Map<string, { item: UIItem; oldestFirst: boolean; req: number }>()
  private serverTotal = 0
  private latestTotal = 0 // the newest count, which a query switch has yet to show
  // The current drain, for pendingEta: start time, items to get through (a
  // mid-run rise joins it rather than restarting the clock), and last count
  // seen. Survives reset() — the count is library-wide, a filter click isn't.
  private drain: { t: number; n: number; last: number } | null = null
  private phCache: Placeholder[] = []
  private slotCache: Slot[] | null = null
  // Items the user is actively waiting on — right now, whatever they just
  // captured. Enrichment lands server-side within a second or two, but the
  // poll's normal cadence is tuned for background backfill (15s once the
  // library has a real pending backlog), so without this the card the user is
  // staring at keeps its heuristic title until the next slow tick.
  // id -> expiry, bounded so an item stuck behind a long queue can't pin the
  // fast cadence on forever.
  private watching = new Map<string, number>() // id -> expiry (epoch ms)
  // Ids removed here, or said by the server to be deleted. A delete waits out
  // App's undo window before it reaches the server, so a change in that window
  // still carries the item — and a fresh capture's enrichment lands in exactly
  // that window, which put the card straight back. An Undo or a new save brings
  // one back, or an answer to a later ticket (requestCounts) than the one here:
  // the last when its delete was known to be done, or Infinity in `held`: those the
  // server may not know of, each with the id after it, or null if not loaded.
  private gone = new Map<string, number>()
  private held = new Map<string, { next?: string } | null>()
  // Which query's pages are current. A query switch used to reset() on the
  // spot, which emptied facets as well as slots: Everything's chip strip is
  // built from facets, so it unmounted along with every card until the new
  // page arrived — a full blink of the page on each chip click. Now the old
  // results stay on screen and the first page of the new query replaces them.
  private gen = 0
  replacing = false // until that first page lands
  private countReq = 0
  private countsFrom = 0 // ticket of the counts currently held

  get generation(): number {
    return this.gen
  }

  // Once everything is loaded, what is loaded is the total. The server can count
  // an item this side cannot place (a search that matches only its article), and
  // a slot for it would be a skeleton that never fills.
  get total(): number {
    return this.next === null ? this.items.length : Math.max(this.serverTotal, this.items.length)
  }

  // Every item is loaded. Not the same as there being no placeholder: the count
  // can briefly be one short of what the server still has to give.
  get complete(): boolean {
    return this.next === null && !this.replacing
  }

  beginQuery(): number {
    this.gen++
    this.replacing = true
    this.loading = false
    return this.gen
  }

  // The counts are the server's: they cover every item the search matches,
  // whatever chips are on, so the loaded run can't recount them. They used to
  // arrive only with a page, so deleting the one GitHub item left "GitHub 1" on
  // the strip, opening an empty board. useItems' refreshCounts re-asks after
  // each add or remove. Every request that brings counts back, page or refresh,
  // takes a ticket as it is sent, and counts are only replaced by a later
  // ticket's: two quick deletes send two refreshes, and either can answer last.
  requestCounts(): number {
    return ++this.countReq
  }

  applyCounts(c: Counts, req: number): boolean {
    if (req < this.countsFrom) return false
    this.countsFrom = req
    this.facets = c.facets
    this.latestTotal = c.total
    if (!this.replacing && this.serverTotal !== c.total) {
      this.serverTotal = c.total
      this.slotCache = null
    }
    return true
  }

  reset(): void {
    this.items = []
    this.known.clear()
    this.left.clear()
    this.missed.clear()
    this.next = null
    this.loading = false
    this.slotCache = null
    // Counts are left to applyCounts: a refresh sent after the query switch
    // can land before its first page, and its counts are the newer ones.
    this.serverTotal = 0
    this.pendingTotal = 0
    this.watching.clear()
  }

  // The page to ask for so that slot `last` is loaded, or null when there is
  // nothing to ask.
  need(last: number): { cursor: string; limit: number } | null {
    // The slots on screen still belong to the old query.
    if (this.replacing || this.loading || this.next === null) return null
    const missing = last + 1 - this.items.length
    if (missing <= 0) return null
    return { cursor: this.next, limit: Math.min(MAX_PAGE, Math.max(PAGE, missing)) }
  }

  // False when the page was dropped, so the caller does not mark a query
  // ready on the strength of another query's results.
  applyPage(p: ItemsPage, gen = this.gen, req = this.requestCounts(), now = Date.now()): boolean {
    // Two quick chip clicks can land the first query's page after the second
    // has begun; applying it would show the wrong filter's results.
    if (gen !== this.gen) return false
    if (this.replacing) {
      this.reset()
      this.replacing = false
    }
    this.loading = false
    if (p.first) {
      this.applyCounts(p.first, req)
      this.serverTotal = this.latestTotal
      this.since = p.first.since
      this.setPending(p.first.pending, now)
    }
    // Already held: a change placed it while this page was on its way. Gone:
    // it was deleted meanwhile.
    for (const item of p.items)
      if (!this.known.has(item.id) && req > (this.gone.get(item.id) ?? -1)) {
        this.items.push(item)
        this.known.add(item.id)
      }
    this.next = p.next
    this.end = p.items[p.items.length - 1]?.ts ?? this.end
    this.slotCache = null
    const missed = [...this.missed.values()]
    this.missed.clear()
    for (const { item, oldestFirst, req } of missed) this.put(item, oldestFirst, req)
    return true
  }

  slots(): Slot[] {
    if (this.slotCache) return this.slotCache
    this.slotCache = Array.from({ length: this.total }, (_, i) => {
      const it = this.items[i]
      if (it) return it
      // Placeholder objects are cached per index so identity is stable
      // across renders (byId maps and React keys depend on it).
      this.phCache[i] ??= { id: `ph:${i}`, ph: true }
      return this.phCache[i]
    })
    return this.slotCache
  }

  insertLocal(item: UIItem, oldestFirst = false): void {
    // Deleted, then saved again: the same item, which was counted, never shown.
    this.gone.delete(item.id)
    this.held.delete(item.id)
    // Already here: a poll can bring a save before the save's own answer does.
    if (!this.known.has(item.id)) this.serverTotal++
    this.put(item, oldestFirst)
  }

  removeLocal(id: string): void {
    this.gone.set(id, Infinity)
    const idx = this.indexOf(id)
    this.held.set(id, idx < 0 ? null : { next: this.items[idx + 1]?.id })
    this.drop(id)
  }

  // The server has done a delete made here. A board left for Settings does not
  // poll to hear it, and went on leaving out an item restored there.
  deleteLanded(id: string): void {
    if (this.held.delete(id)) this.gone.set(id, this.countReq)
  }

  // For page requests: the server still has an item deleted here until its
  // Undo lapses, and its counts must match what the board shows.
  excluded(): string[] {
    return [...this.held.keys()]
  }

  // The Undo. Back in front of the item it was in front of, which is its place
  // among others of the same date too, then past anything put there since that
  // belongs after it. One that was not loaded goes wherever its date says.
  restoreLocal(item: UIItem, query: PagerQuery = {}): void {
    const was = this.held.get(item.id)
    if (was === undefined) return // deleted on another device meanwhile
    this.gone.delete(item.id)
    this.held.delete(item.id)
    const oldestFirst = query.sort === 'oldest'
    if (was) this.serverTotal++
    else if (!matchesLocal(item, query)) return
    let at = was?.next ? this.indexOf(was.next) : -1
    if (at < 0) {
      this.put(item, oldestFirst)
      return
    }
    const ts = item.ts ?? 0
    const isAfter = (i: UIItem) => (oldestFirst ? (i.ts ?? 0) > ts : (i.ts ?? 0) < ts)
    while (at > 0 && isAfter(this.items[at - 1])) at--
    this.items.splice(at, 0, item)
    this.known.add(item.id)
    this.slotCache = null
  }

  patchLocal(id: string, patch: Partial<UIItem>): void {
    const idx = this.indexOf(id)
    if (idx < 0) return
    this.items[idx] = { ...this.items[idx], ...patch }
    this.slotCache = null
  }

  applyDelta(d: ItemsDelta, query: PagerQuery, now = Date.now(), req = this.requestCounts()): void {
    this.setPending(d.pending, now)
    for (const id of d.deleted) {
      this.gone.set(id, this.countReq)
      this.held.delete(id)
      this.drop(id)
    }
    for (const item of d.items)
      if (this.known.has(item.id) || matchesLocal(item, query)) this.put(item, query.sort === 'oldest', req)
  }

  private put(item: UIItem, oldestFirst: boolean, req = this.countReq): void {
    if (req <= (this.gone.get(item.id) ?? -1)) return
    const idx = this.indexOf(item.id)
    if (idx < 0) {
      this.place(item, oldestFirst, req)
      return
    }
    // Keep the held object when nothing changed, so the card never re-renders.
    if (JSON.stringify(this.items[idx]) === JSON.stringify(item)) return
    this.items[idx] = item
    this.slotCache = null
  }

  // Into the loaded run where its date puts it: an import keeps its original
  // date, so it can land anywhere. One that belongs past the end of the run is
  // left for its own page, unless there are no more pages. Of two with the same
  // date the one added later is the newer, as on the server.
  private place(item: UIItem, oldestFirst: boolean, req: number): void {
    const ts = item.ts ?? 0
    const at = this.items.findIndex(i => (oldestFirst ? (i.ts ?? 0) > ts : (i.ts ?? 0) <= ts))
    // Placed at once, a changed card of an import went ahead of others of its
    // second. Always left for a page, a restored last card was never seen again.
    const tied = ts === this.end && !this.left.has(item.id)
    if (this.next !== null && (tied || (at < 0 && (oldestFirst ? ts > this.end : ts < this.end)))) {
      if (this.loading || tied) this.missed.set(item.id, { item, oldestFirst, req })
      this.slotCache = null // the count may have grown
      return
    }
    this.items.splice(at < 0 ? this.items.length : at, 0, item)
    this.known.add(item.id)
    this.slotCache = null
  }

  private drop(id: string): void {
    const idx = this.indexOf(id)
    if (idx < 0) return
    this.items.splice(idx, 1)
    this.known.delete(id)
    this.left.add(id)
    this.serverTotal--
    this.slotCache = null
  }

  private indexOf(id: string): number {
    return this.known.has(id) ? this.items.findIndex(i => i.id === id) : -1
  }

  private setPending(n: number, now: number): void {
    const d = this.drain
    if (!d || d.last === 0) this.drain = { t: now, n, last: n }
    else {
      if (n > d.last) d.n += n - d.last
      d.last = n
    }
    this.pendingTotal = n
  }

  // Ms until nothing is pending at the rate the count has fallen since the
  // drain started, or null while there's too little to go on (one pass takes 5-25s).
  pendingEta(now: number): number | null {
    const d = this.drain
    if (!d || !this.pendingTotal) return null
    const done = d.n - this.pendingTotal
    const spent = now - d.t
    if (spent < 120_000 || done < 5) return null
    return (this.pendingTotal * spent) / done
  }

  // Loaded slots in [first,last] that are Instagram posts still missing a
  // thumbnail — candidates for priority fetching. Reuses source.ts's own
  // reels/igposts matchers (already precise: /reel/ vs /p/) instead of a third,
  // looser "is this Instagram" regex.
  thumbless(first: number, last: number): string[] {
    return this.items
      .slice(Math.max(0, first), last + 1)
      .filter(it => !it.thumb && it.url && (SOURCE_BY_KEY.reels?.test(it) || SOURCE_BY_KEY.igposts?.test(it)))
      .map(it => it.id)
  }

  // Ms until the next poll for changes. It never stops: it used to run only
  // while something was pending, so an item saved from the phone onto a quiet
  // library never reached an open board — nothing was pending when it was saved,
  // and it was enriched before anything asked again. The 15s rate is for a
  // library-wide backlog (a bulk re-tag, a fresh import) nobody watches tick
  // by tick; it must not slow down an item the user just captured, hence the
  // watched check first.
  pollDelay(now: number): number {
    if (this.watchingCount(now) > 0) return 1200
    return this.pendingTotal > 50 ? 15000 : 4000
  }

  // Mark ids worth polling fast for until they finish enriching.
  watch(ids: string[], now: number, ttlMs: number): void {
    const until = now + ttlMs
    for (const id of ids) this.watching.set(id, until)
  }

  // How many watched ids are still worth the fast cadence: not expired, still
  // loaded in this view, and still flagged pending by the server. Anything
  // else is dropped so the poll falls back to its normal rate.
  watchingCount(now: number): number {
    let count = 0
    for (const [id, until] of this.watching) {
      if (now <= until && this.items[this.indexOf(id)]?.pending) count++
      // Expired, gone from this view (deleted, or filtered out by a query
      // change) or already enriched: there is nothing left to wait for.
      else this.watching.delete(id)
    }
    return count
  }
}
