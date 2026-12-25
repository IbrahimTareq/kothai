// What Everything is narrowed to: kinds and sources are any of those picked, a date
// is one year or one month of it, and a save has every tag.
import type { ItemsQuery } from '@kothai/api'
import type { IconName } from '../ui/Icon'
import { filterIcon, SOURCES, TYPES } from './source.ts'
import { MONTHS } from './when.ts'

export interface Filters {
  types: string[]
  sources: string[]
  when: string | null // "2025" or "2025-03"
  tags: string[]
}
export const NONE: Filters = { types: [], sources: [], when: null, tags: [] }

/** Absent, not empty: the query is the cache's key. */
export const toQuery = (f: Filters): Pick<ItemsQuery, 'type' | 'source' | 'when' | 'tag'> => ({
  ...(f.types.length ? { type: f.types.join() } : {}),
  ...(f.sources.length ? { source: f.sources.join() } : {}),
  ...(f.when ? { when: f.when } : {}),
  ...(f.tags.length ? { tag: f.tags.join() } : {}),
})

type Many = 'types' | 'sources' | 'tags'
export const flip = (f: Filters, key: Many, value: string): Filters => ({
  ...f,
  [key]: f[key].includes(value) ? f[key].filter(v => v !== value) : [...f[key], value],
})

export const whenLabel = (when: string) => {
  const [year, month] = when.split('-')
  return month ? `${MONTHS[Number(month) - 1]} ${year}` : year
}
const named = (list: { key: string }[], key: string, name: string | undefined) =>
  name ?? list.find(x => x.key === key)?.key ?? key
export const typeLabel = (key: string) => named(TYPES, key, TYPES.find(t => t.key === key)?.many)
export const sourceLabelOf = (key: string) => named(SOURCES, key, SOURCES.find(s => s.key === key)?.label)

/** Each one that is on, and what is left with it taken off. */
export const chosen = (f: Filters): { label: string; icon?: IconName; without: Filters }[] => [
  ...f.types.map(t => ({ label: typeLabel(t), icon: filterIcon(t), without: flip(f, 'types', t) })),
  ...f.sources.map(s => ({ label: sourceLabelOf(s), icon: filterIcon(s), without: flip(f, 'sources', s) })),
  ...(f.when ? [{ label: whenLabel(f.when), without: { ...f, when: null } }] : []),
  ...f.tags.map(t => ({ label: `#${t}`, without: flip(f, 'tags', t) })),
]

/** The keys there are saves for, or that are on: one that is on must be there to be
 * turned off. In our own order, and those this app has not heard of last. */
export function offered(counts: Record<string, number>, on: string[], order: { key: string }[]): string[] {
  const keys = [...new Set([...on, ...Object.keys(counts).filter(k => counts[k])])]
  const at = (k: string) => order.findIndex(o => o.key === k) + 1 || order.length + 1
  return keys.sort((a, b) => at(a) - at(b))
}
