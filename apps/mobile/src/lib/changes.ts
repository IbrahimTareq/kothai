// What a list on screen does with "what changed since": kept pure so it is
// tested without a phone (test/mobile/changes.test.ts). useItems.ts asks.
import type { Changes, Item, ItemsPage } from '@kothai/api'

export interface Pages {
  pages: ItemsPage[]
  pageParams: unknown[]
}
type Delta = Exclude<Changes, { resync: true }>

export function dropItem(data: Pages, id: string): Pages {
  let dropped = 0
  const pages = data.pages.map(p => {
    const items = p.items.filter(i => i.id !== id)
    dropped += p.items.length - items.length
    return items.length === p.items.length ? p : { ...p, items }
  })
  return dropped ? { ...data, pages: count(pages, -dropped) } : data
}

export function replaceItem(data: Pages, item: Item): Pages {
  if (!data.pages.some(p => p.items.some(i => i.id === item.id))) return data
  return {
    ...data,
    pages: data.pages.map(p =>
      p.items.some(i => i.id === item.id) ? { ...p, items: p.items.map(i => (i.id === item.id ? item : i)) } : p,
    ),
  }
}

// `plain`: nothing is searched or filtered, so a newer item belongs on top.
// Under a search only the server can say, and `ask` is true when it should be:
// not for an older one, or work in the background would ask every few seconds.
export function applyChanges(data: Pages, d: Delta, plain: boolean): { data: Pages; ask: boolean } {
  let next = data
  for (const id of d.deleted) next = dropItem(next, id)
  const gone = new Set(d.deleted)
  const known = new Set(next.pages.flatMap(p => p.items.map(i => i.id)))
  const top = next.pages[0]?.items[0]?.createdAt ?? ''
  // The date the loaded pages reach back to: all the way, once there are no more.
  const end = next.pages.at(-1)?.next ? (next.pages.flatMap(p => p.items).at(-1)?.createdAt ?? '') : ''
  const fresh: Item[] = []
  let back = false
  for (const item of d.items) {
    if (known.has(item.id)) next = replaceItem(next, item)
    // An older one that is not loaded is on a page still to come.
    else if (gone.has(item.id)) continue
    else if (item.createdAt >= top) fresh.push(item)
    // Unless that page is loaded. Then it came back from the trash, and left
    // out, the list stayed one short until it was pulled.
    else if (item.createdAt >= end) back = true
  }
  if (plain && fresh.length) {
    fresh.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const [first, ...rest] = next.pages
    next = { ...next, pages: count([{ ...first, items: [...fresh, ...first.items] }, ...rest], fresh.length) }
  }
  const [first, ...rest] = next.pages
  if (first?.first)
    next = { ...next, pages: [{ ...first, first: { ...first.first, since: d.cursor, pending: d.pending } }, ...rest] }
  return { data: next, ask: plain ? back : fresh.length > 0 }
}

// What is similar in meaning, under a search's exact matches: once the last of
// them has come (at once when there are none), and none of them a second time.
// `similar` is undefined until the server has answered.
export function similarBelow(exact: Item[], done: boolean, similar: Item[] | undefined): Item[] {
  if (!done || !similar) return []
  const shown = new Set(exact.map(i => i.id))
  return similar.filter(i => !shown.has(i.id))
}

// Ms until the next ask. Fast while a card on screen is waiting for its picture
// or title; slow through a library-wide backlog nobody watches card by card.
export function pollDelay(data: Pages | undefined): number {
  const top = data?.pages[0]
  if (top?.items.slice(0, 6).some(i => i.pending && !i.fetched)) return 1500
  return (top?.first?.pending ?? 0) > 50 ? 15_000 : 4000
}

function count(pages: ItemsPage[], by: number): ItemsPage[] {
  const [first, ...rest] = pages
  if (!first?.first) return pages
  return [{ ...first, first: { ...first.first, total: Math.max(0, first.first.total + by) } }, ...rest]
}
