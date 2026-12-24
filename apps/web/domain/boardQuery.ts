// nav + chips → the server query for the Everything board.
//
// This is the client half of a contract with apps/server/data/query.ts, and it
// lived as four const declarations in the middle of App's render. The rules it
// encodes are not obvious and nothing checked them:
//
//   - Chips are multi-select and sorted into facets here. Selecting Instagram
//     AND TikTok widens to either; adding Videos then narrows that to the
//     videos among them — OR within a facet, AND across them.
//   - A direct type-nav (/video) filters server-side and OUTRANKS the type
//     chips, which is why navType is checked first.
//
// `knownTypes` is passed in rather than imported so this module stays free of
// components/icons.tsx, which carries JSX and cannot be loaded by node --test.
import type { UIItem } from '../types'
import { matchesWords } from './searchWords.ts'
import { SOURCE_BY_KEY } from './source.ts'

// Navs that are their own screen rather than a filtered board.
const NON_BOARD_NAVS = new Set(['core', 'settings', 'spaces', 'declutter'])

function isBoardNav(nav: string): boolean {
  return !NON_BOARD_NAVS.has(nav) && !nav.startsWith('space:') && !nav.startsWith('settings:')
}

export function boardQuery(
  nav: string,
  chips: readonly string[],
  search: string,
  sort: string,
  knownTypes: ReadonlySet<string>,
  isSourceKey: (key: string) => boolean,
): { query: PagerQuery; active: boolean } {
  const source = chips.filter(isSourceKey).join(',') || undefined
  const chipType = chips.filter(k => !isSourceKey(k)).join(',') || undefined
  const navType = nav !== 'all' && !nav.startsWith('space:') && knownTypes.has(nav) ? nav : undefined
  return {
    query: { type: navType ?? chipType, source, q: search, sort },
    active: isBoardNav(nav),
  }
}

export interface PagerQuery {
  type?: string
  source?: string
  q?: string
  space?: string
  sort?: string
}

// Client mirror of the server-side filter, for deciding whether an
// optimistically saved note belongs in the current view.
export function matchesLocal(item: UIItem, query: PagerQuery): boolean {
  // Membership of a space can't be mirrored client-side — an item alone
  // doesn't say which spaces it belongs to, unlike type/source/q which
  // are derivable from the item itself. Without this guard, applyDelta's
  // "is this unknown note newer than what's loaded" check would treat any
  // vault-wide change as belonging to the open space and leak unrelated
  // items into its board. Members added while a Space is open show up next
  // full fetch instead (Space.tsx's SpaceView already handles removal
  // locally via removeLocal, so this only affects the addition path).
  if (query.space) return false
  // Mirrors applyFilters' OR-within-a-facet: a note matches if it is ANY of the
  // selected types, and from ANY of the selected sources.
  const types = (query.type || '').split(',').filter(Boolean)
  if (types.length && !types.includes(item.type)) return false
  const sources = (query.source || '').split(',').filter(Boolean)
  if (sources.length && !sources.some(k => SOURCE_BY_KEY[k]?.test(item))) return false
  if (query.q?.trim()) {
    const text = [item.title, item.summary, item.siteText, item.note, item.url, ...item.tags].filter(Boolean).join('\n')
    if (!matchesWords(text, query.q)) return false
  }
  return true
}
