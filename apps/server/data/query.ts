// Pure filter and facet arithmetic for GET /items.
// Reads only the few fields below; no store or HTTP imports, so every function
// here is unit-testable with plain arrays.
import type { Facets, ItemType } from '@kothai/api'

// Everything a filter looks at.
interface Row {
  type: ItemType
  url: string | null
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Mirror of apps/web/domain/source.ts SOURCES. Kept in sync by the parity test in
// test/source.test.ts — this is the one place those predicates are
// duplicated, and facet counts are wrong if they drift.
const PLATFORM_TESTS: [string, (url: string, host: string) => boolean][] = [
  ['github', (_, host) => /(^|\.)github\.com$/.test(host)],
  ['reels', url => /instagram\.com\/reel/i.test(url)],
  ['igposts', url => /instagram\.com\/p\//i.test(url)],
  ['x', (_, host) => /(^|\.)(twitter\.com|x\.com)$/.test(host)],
  ['tiktok', (_, host) => /(^|\.)tiktok\.com$/.test(host)],
  ['reddit', (_, host) => /(^|\.)reddit\.com$/.test(host)],
]

export function sourceKey(n: Pick<Row, 'url'>): string | null {
  const url = n.url || ''
  // Once, not once per platform: this runs for every item on every page.
  const host = hostOf(url)
  for (const [key, test] of PLATFORM_TESTS) if (test(url, host)) return key
  return host ? 'web' : null
}

// Narrow `notes` (already in canonical order) by any of: type, source
// key. Absent params skip their filter.
// `type` and `source` accept a single value or a comma-separated list. The
// semantics are ordinary faceted search: OR **within** a facet, AND **across**
// them — picking Instagram and TikTok widens to either, while adding Videos
// narrows that to the videos among them. A list that ANDed within a facet
// would always be empty (nothing is both a video and a note).
function toList(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v.filter(Boolean)
  if (typeof v === 'string' && v)
    return v
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  return []
}

interface QueryFilters {
  type?: string | string[]
  source?: string | string[]
}

export function applyFilters<T extends Row>(notes: T[], { type, source }: QueryFilters = {}): T[] {
  let out = notes
  const types = toList(type)
  if (types.length) out = out.filter(n => types.includes(n.type))
  const sources = toList(source)
  // sourceKey answers null for a note that belongs to no platform, and null is
  // never a member of `sources` (toList drops empties), so it is filtered out
  // explicitly rather than compared.
  if (sources.length)
    out = out.filter(n => {
      const key = sourceKey(n)
      return key !== null && sources.includes(key)
    })
  return out
}

export function facetsOf(notes: Row[]): Facets {
  const types: Record<string, number> = {}
  const sources: Record<string, number> = {}
  for (const n of notes) {
    types[n.type] = (types[n.type] || 0) + 1
    const s = sourceKey(n)
    if (s) sources[s] = (sources[s] || 0) + 1
  }
  return { types, sources }
}
