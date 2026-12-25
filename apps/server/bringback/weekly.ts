// "Worth another look": three old, unopened saves a week, each like something
// saved lately. Picked by the tags they share, so it costs nothing, works with
// AI off, and the reason given is one the person can check.
import { cardsFor } from '../core/db/board.ts'
import { countItems } from '../core/db/items.ts'
import type { ItemCard } from '../core/db/items.ts'
import { transaction } from '../core/db/open.ts'
import { addShown, newestTagged, shownIn, tagCounts, unopened } from '../core/db/shown.ts'
import type { Choice, Shown, Tagged } from '../core/db/shown.ts'

const PICKS = 3
const ALIKE = 2 // shared tags
const RECENT = 30
// Months. The second fills what the first leaves free: held to six months alone,
// a new library would show nothing for half a year.
const TIERS = [6, 1]

const shared = (a: Tagged, b: Tagged) => a.tags.filter(t => b.tags.includes(t))

interface Pair {
  o: Tagged
  r: Tagged
  score: number
}

// Every old save with every recent one it is alike to. By way of the tags the
// recent ones have, not by comparing all with all: asked again on each visit
// while fewer than three fit, that held a 10,000-save library's server 100 ms.
function pairsOf(old: Tagged[], recent: Tagged[], weight: (tag: string) => number): Pair[] {
  const having = new Map<string, number[]>()
  for (const [n, r] of recent.entries()) for (const t of r.tags) having.set(t, [...(having.get(t) ?? []), n])
  // A library last added to months ago: its newest saves are themselves old, and
  // each would be offered for being like itself.
  const newest = new Set(recent.map(r => r.id))
  const pairs: Pair[] = []
  for (const o of old) {
    const tags = o.tags.filter(t => having.has(t))
    if (tags.length < ALIKE || newest.has(o.id)) continue
    const count = recent.map(() => 0)
    const score = recent.map(() => 0)
    for (const t of tags)
      for (const n of having.get(t) ?? []) {
        count[n]++
        score[n] += weight(t)
      }
    for (const [n, r] of recent.entries()) if (count[n] >= ALIKE) pairs.push({ o, r, score: score[n] })
  }
  return pairs
}

function choose(pairs: Pair[], have: Shown[]): Choice[] {
  const taken = have.map(h => h.item)
  const reasons = new Set(have.map(h => h.because))
  const chosen: Choice[] = []
  while (taken.length < PICKS) {
    let best: Pair | null = null
    // Only above, so of two that fit equally the one saved first wins.
    for (const p of pairs)
      if ((!best || p.score > best.score) && !reasons.has(p.r.id))
        if (!taken.some(t => t.id === p.o.id || shared(t, p.o).length >= ALIKE)) best = p
    if (!best) break
    taken.push(best.o)
    reasons.add(best.r.id)
    chosen.push({ id: best.o.id, because: best.r.id })
  }
  return chosen
}

// The Monday it began, by the server's own clock. Stepped back by days, not by
// milliseconds, which land on the wrong day in a week when the clocks change.
export function weekOf(now: number): string {
  const d = new Date(now)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export interface Week {
  week: string
  picks: { item: ItemCard; because: { id: string; title: string; createdAt: string } | null }[]
}

// Chosen when first asked for and kept, or opening one would change the others.
// Places still free are filled later in the week: halfway through an import few
// saves have their tags yet.
export function thisWeek(userId: string, now = Date.now()): Week {
  return transaction(() => {
    const week = weekOf(now)
    const before = shownIn(userId, week)
    if (before.some(s => s.hidden)) return { week, picks: [] }
    if (before.length < PICKS) fill(userId, week, now)
    const shown = shownIn(userId, week)
    // Live ones only: a pick in the trash leaves the row, and a reason in it is
    // no reason to give.
    const live = new Map(
      cardsFor(userId, [...new Set(shown.flatMap(s => (s.because ? [s.item.id, s.because] : [s.item.id])))]).map(c => [
        c.id,
        c,
      ]),
    )
    return {
      week,
      picks: shown.flatMap(s => {
        const item = live.get(s.item.id)
        const why = s.because ? live.get(s.because) : undefined
        // The words its own card is headed by.
        const because = why ? { id: why.id, title: why.siteTitle || why.title, createdAt: why.createdAt } : null
        return item ? [{ item, because }] : []
      }),
    }
  })
}

function fill(userId: string, week: string, now: number): void {
  const recent = newestTagged(userId, RECENT)
  const tags = [...new Set(recent.flatMap(r => r.tags))]
  const counts = tagCounts(userId, tags)
  const all = countItems(userId)
  const weight = (tag: string) => Math.log(all / (counts.get(tag) ?? 1))
  for (const months of TIERS) {
    const have = shownIn(userId, week)
    if (have.length === PICKS) return
    addShown(userId, week, now, choose(pairsOf(unopened(userId, now, months, tags, ALIKE), recent, weight), have))
  }
}
