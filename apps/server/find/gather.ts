// The saves of use to something, wherever in the library they are. One search
// finds what mentions the thing: "building a drone washing business" found the
// drones and missed the saves on getting reviews and local customers. So several
// searches, and the language model says which of what they found belong.
import type { Hit } from './search.ts'
import { reciprocalRankFusion, search } from './search.ts'
import { queryMeaning } from './query.ts'
import { CANDIDATES, judge } from './rerank.ts'

// Of each search. A space of everything on one subject wants all of it, and a
// real library held over a hundred saves about one.
const DEEP = 60
// Of all of them together: four re-ranks at once, a few cents at most.
const POOL = CANDIDATES * 4

export interface Gathered {
  hits: Hit[] // best first
  more: boolean // it was still finding some when it stopped looking
}

// Null when the model could not say which belong. Never search's own order
// instead, as Ask does: what is filed on the strength of this was not looked
// at by anyone.
export async function gather(userId: string, about: string, searches: string[]): Promise<Gathered | null> {
  const lists = await Promise.all(
    searches.map(async text =>
      search({ userId, text, use: 'ask', meaning: await queryMeaning(userId, text), top: DEEP }),
    ),
  )
  const byId = new Map(lists.flat().map(h => [h.itemId, h]))
  const found = [...reciprocalRankFusion(lists.map(l => l.map(h => h.itemId))).keys()].flatMap(id => byId.get(id) ?? [])
  const pool = found.slice(0, POOL)
  // Dealt out like cards, so that each lot has some of the best in it. Shown only
  // weak ones, the model picks the best of those: asked again to fill a space
  // that had every Cricut save, it added fourteen that were not.
  const lots = Math.ceil(pool.length / CANDIDATES)
  const judged = await Promise.all(
    Array.from({ length: lots }, (_, lot) =>
      judge(
        userId,
        about,
        pool.filter((_, i) => i % lots === lot),
        CANDIDATES,
      ),
    ),
  )
  const kept: Hit[][] = []
  for (const lot of judged) {
    if (!lot) return null
    kept.push(lot)
  }
  const hits = Array.from({ length: CANDIDATES }, (_, i) => kept.flatMap(lot => lot[i] ?? [])).flat()
  // Meaning always finds sixty of something, so a full search says nothing alone:
  // four saves on drones were filed with "there may be more".
  const last = new Set(pool.slice(-CANDIDATES).map(h => h.itemId))
  const cut = found.length > pool.length || lists.some(l => l.length >= DEEP)
  return { hits, more: cut && hits.some(h => last.has(h.itemId)) }
}
