// "Sort my saves": the model picks the spaces a library should have, puts every
// save in one or two of them or in none, and it can all be taken back.
//
// Nothing is filed until every save has been judged: half a library sorted
// looks like a whole one sorted badly.
import type { SpaceSort } from '@kothai/api'
import * as ai from '../ai/index.ts'
import type { PickedSpace } from '../ai/sort.ts'
import { withTrigger } from '../ai/usage.ts'
import { listItems } from './db/items.ts'
import type { ItemCard } from './db/items.ts'
import { transaction } from './db/open.ts'
import { createSort, latestSort, markSorted, saveSort } from './db/sorts.ts'
import type { FiledSpace } from './db/sorts.ts'
import * as spaces from './db/spaces.ts'
import { sameName, takeBackFiled } from './file-saves.ts'

// Fewer have no subjects to speak of.
const FEWEST = 50
// Of 1,814 real saves none was left out of an answer at this size, and eight at
// once took a minute.
const LOT = 40
const AT_ONCE = 8
// What the spaces are picked from.
const TITLES = 600
const TOPICS = 60
const TAG_USES = 8

type Target = PickedSpace & { id: string | null } // null: still to be made

const counts = (words: string[]): [string, number][] => {
  const n = new Map<string, number>()
  for (const w of words) n.set(w, (n.get(w) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])
}

function some<T>(all: T[], n: number): T[] {
  const left = [...all]
  return Array.from({ length: Math.min(n, all.length) }, () => {
    const i = Math.floor(Math.random() * left.length)
    return left.splice(i, 1)[0]
  })
}

// An answer that could not be read is asked for once more, and only once: a
// model that cannot do this would be asked, and paid for, all night.
async function twice<T>(ask: () => Promise<T | null>, failed: string): Promise<T> {
  const answer = (await ask()) ?? (await ask())
  if (answer === null) throw new Error(failed)
  return answer
}

async function targetsFor(userId: string, items: ItemCard[]): Promise<Target[]> {
  const have = spaces.all(userId)
  const picked = await twice(
    () =>
      ai.sorting.pickSpaces({
        total: items.length,
        topics: counts(items.map(i => i.category)).slice(0, TOPICS),
        // A handle says who, not what.
        tags: counts(items.flatMap(i => i.tags).filter(t => !t.startsWith('@'))).filter(([, n]) => n >= TAG_USES),
        titles: some(items, TITLES).map(i => i.title),
        have: have.map(s => s.name),
      }),
    'the model did not say which spaces to make',
  )
  return [
    ...have.filter(s => s.auto).map(s => ({ id: s.id, name: s.name, holds: s.description ?? '' })),
    ...picked.filter(p => !have.some(s => sameName(s.name, p.name))).map(p => ({ id: null, ...p })),
  ]
}

// Which saves go in each target.
async function judge(targets: Target[], items: ItemCard[], onLot: (n: number) => void): Promise<string[][]> {
  const into: string[][] = targets.map(() => [])
  if (!targets.length) return into
  const lots = Array.from({ length: Math.ceil(items.length / LOT) }, (_, i) => items.slice(i * LOT, (i + 1) * LOT))
  const worker = async () => {
    for (let lot = lots.shift(); lot; lot = lots.shift()) {
      const saves = lot.map(({ title, summary }) => ({ title, summary }))
      const places = await twice(
        () => ai.sorting.sortSaves(targets, saves),
        'the model did not say where every save goes',
      )
      for (const [i, item] of lot.entries()) for (const at of places[i]) into[at].push(item.id)
      onLot(lot.length)
    }
  }
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
  } finally {
    lots.length = 0 // the others stop too: nothing they find will be filed
  }
  return into
}

// One target as the library is now, a minute after it was read: what the person
// did meanwhile wins.
function file(userId: string, target: Target, found: string[], live: string[]): FiledSpace | null {
  const wanted = new Set(found)
  const theirs = target.id ? spaces.get(userId, target.id) : null
  const mayFill = target.id ? theirs?.auto : !spaces.all(userId).some(s => sameName(s.name, target.name))
  if (!mayFill) return null
  const added = live.filter(id => wanted.has(id) && !theirs?.removedIds.includes(id) && !theirs?.itemIds.includes(id))
  if (!added.length) return null
  const made = { name: target.name, description: target.holds }
  const id = theirs?.id ?? spaces.create(userId, { ...made, auto: true }).id
  // Each goes in front of the last, so the newest goes in at the end.
  spaces.addItems(userId, id, added.toReversed())
  return { id, added, wereOut: [], made: theirs ? null : made }
}

async function run(userId: string, id: string, items: ItemCard[], all: ItemCard[]): Promise<void> {
  // Null once the library was wiped or replaced under it.
  const mine = () => {
    const now = latestSort(userId)
    return now?.id === id && now.state === 'running' ? now : null
  }
  try {
    const targets = items.length ? await targetsFor(userId, all) : []
    const into = await judge(targets, items, n => {
      const now = mine()
      if (now) saveSort({ ...now, done: now.done + n })
    })
    transaction(() => {
      const now = mine()
      if (!now) return
      const live = listItems(userId).map(i => i.id)
      // A new space goes in front of the others: made last, the fullest leads.
      const fewestFirst = targets.map((t, i) => ({ t, found: into[i] })).sort((a, b) => a.found.length - b.found.length)
      const filed = fewestFirst.flatMap(({ t, found }) => file(userId, t, found, live) ?? [])
      markSorted(
        userId,
        items.map(i => i.id),
      )
      saveSort({ ...now, state: 'done', done: now.total, filed: filed.toReversed() })
    })
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    console.error('[sort] nothing was filed:', error)
    const now = mine()
    if (now) saveSort({ ...now, state: 'failed', error })
  }
}

export function startSort(userId: string): { id: string } | 'busy' | 'too_few' {
  if (latestSort(userId)?.state === 'running') return 'busy'
  // One still being read has no title to judge it by. It is sorted once it does.
  const all = listItems(userId).filter(i => !i.pending)
  if (all.length < FEWEST) return 'too_few'
  const placed = new Set(spaces.all(userId).flatMap(s => (s.auto ? s.itemIds : [])))
  const items = all.filter(i => !placed.has(i.id))
  const id = createSort(userId, items.length)
  void withTrigger('sort', () => run(userId, id, items, all))
  return { id }
}

export function lastSort(userId: string): SpaceSort | null {
  const sort = latestSort(userId)
  if (!sort) return null
  const { state, at, done, total, error, filed } = sort
  const names = new Map(spaces.all(userId).map(s => [s.id, s.name]))
  return {
    state,
    at,
    done,
    total,
    left: total - new Set(filed.flatMap(f => f.added)).size,
    spaces: filed.map(({ id, added, made }) => ({
      id,
      name: names.get(id) ?? made?.name ?? '',
      made: made !== null,
      count: added.length,
    })),
    ...(error ? { error } : {}),
  }
}

// False when there is nothing to take back. Taken back already, it is left as it is.
export function undoSort(userId: string): boolean {
  return transaction(() => {
    const sort = latestSort(userId)
    if (sort?.state === 'undone') return true
    if (sort?.state !== 'done') return false
    for (const space of sort.filed) takeBackFiled(userId, space)
    saveSort({ ...sort, state: 'undone' })
    return true
  })
}
