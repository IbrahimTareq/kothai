// "Sort my saves" drawn as cards dealt into spaces: which fly, and when, from what
// the server says every couple of seconds.
import type { SortCard, SortNow } from '@kothai/api'

export const LOOK_MS = 2000 // from one look to the next
const MOST = 8 // in that time: more are a blur

export interface Flight {
  key: string
  space: string // its name: one still to be made has no id
  card: SortCard
  after: number // ms
}

// The saves that are new in each space, the spaces taking turns. None at the
// first look: what is there already did not just arrive.
// `dealt`: how many each has had. The fewest come first, or with more spaces than
// fly at a time the last ones were empty to the end.
export function flightsOf(
  before: SortNow | undefined,
  now: SortNow | undefined,
  dealt: ReadonlyMap<string, number> = new Map(),
): Flight[] {
  if (!before || !now) return []
  const had = (name: string) => dealt.get(name) ?? 0
  const waiting = [...now.spaces].sort((a, b) => had(a.name) - had(b.name))
  const fresh = waiting.map(({ name, cards }) => {
    const seen = new Set(before.spaces.find(s => s.name === name)?.cards.map(c => c.id))
    return cards.filter(c => !seen.has(c.id)).map(card => ({ key: `${name}/${card.id}`, space: name, card }))
  })
  const turns = Math.max(0, ...fresh.map(cards => cards.length))
  const all = Array.from({ length: turns }, (_, i) => fresh.flatMap(cards => cards[i] ?? [])).flat()
  const flying = all.slice(0, MOST)
  return flying.map((f, i) => ({ ...f, after: Math.round((i * LOOK_MS) / flying.length) }))
}

/** The spaces to show beside the deal: those it is not itself showing. */
export function outside<T extends { id: string }>(all: T[], sort: { now?: SortNow; spaces: { id: string }[] }): T[] {
  const dealt = new Set([...(sort.now?.spaces ?? []), ...sort.spaces].map(s => s.id))
  return all.filter(s => !dealt.has(s.id))
}
