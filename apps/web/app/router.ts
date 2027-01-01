// router.ts — tiny history-based router mapping URL paths to Kothai's nav.
// No dependency: the whole app is one <App> switching on `nav`, so routing is
// just a bijection between that state and the pathname.

export interface Route {
  nav: string
  item?: string
  chat?: string
}

// Storable types get their own filtered gallery at /type/<type>.
const TYPES = ['link', 'video', 'image', 'pdf', 'note', 'audio']

// Settings is an index of these pages, each at /settings/<page>.
const SETTINGS_PAGES = ['ai', 'import', 'backups', 'trash', 'people', 'keys']

// URL path → app state. Home and any unknown path land on Everything.
export function pathToRoute(pathname: string): Route {
  const seg = pathname.replace(/^\/+|\/+$/g, '').split('/')
  // An expanded tile is a trailing `/item/<id>` on whatever view it was opened
  // from (/item/<id>, /type/video/item/<id>, /space/<cid>/item/<id>), so the
  // underlying board survives a refresh and Back just closes the overlay.
  let item: string | undefined
  const at = seg.lastIndexOf('item')
  if (at >= 0 && seg.length === at + 2 && seg[at + 1]) {
    item = decodeURIComponent(seg[at + 1])
    seg.splice(at, 2)
    if (!seg.length) seg.push('')
  }
  const nav = navOf(seg)
  // An open conversation is part of the location: /ask/<chatId> makes a chat
  // shareable, survives a refresh, and gives Back something to return from.
  if (nav === 'core' && seg[1]) return { nav, chat: decodeURIComponent(seg[1]) }
  return item ? { nav, item } : { nav }
}

function navOf(seg: string[]): string {
  switch (seg[0]) {
    case '':
      return 'all'
    case 'everything':
      return 'all'
    case 'ask':
      return 'core'
    case 'spaces':
      return 'spaces'
    case 'declutter':
      return 'declutter'
    case 'settings':
      return SETTINGS_PAGES.includes(seg[1]) ? `settings:${seg[1]}` : 'settings'
    case 'type':
      return TYPES.includes(seg[1]) ? seg[1] : 'all'
    case 'space':
      return seg[1] ? `space:${seg[1]}` : 'all'
    default:
      return 'all'
  }
}

// App state → URL path. `core` is the Ask screen (the only remaining core view).
export function routeToPath(nav: string, item?: string): string {
  const base = baseOf(nav)
  if (!item) return base
  return `${base === '/' ? '' : base}/item/${encodeURIComponent(item)}`
}

// The Ask screen with a conversation open. Separate from routeToPath because a
// chat id hangs off /ask directly, where an item id hangs off /item.
export function chatPath(chatId: string | null): string {
  return chatId ? `/ask/${encodeURIComponent(chatId)}` : '/ask'
}

function baseOf(nav: string): string {
  switch (nav) {
    case 'core':
      return '/ask'
    case 'all':
      return '/'
    case 'spaces':
      return '/spaces'
    case 'declutter':
      return '/declutter'
    case 'settings':
      return '/settings'
    default:
      if (nav.startsWith('settings:')) return `/settings/${nav.slice(9)}`
      return nav.startsWith('space:') ? `/space/${nav.slice(6)}` : `/type/${nav}`
  }
}

// What is on the board is part of where you are: the search, the chips and the
// order. Only the search was in the address, so a reload or a shared link
// dropped the rest. `isChip` turns away a key no chip has: it would filter the
// board to nothing with nothing lit to say why.
export function boardOf(
  search: string,
  isChip: (key: string) => boolean,
): { q: string; filter: string[]; sort: 'newest' | 'oldest' } {
  const p = new URLSearchParams(search)
  return {
    q: p.get('q') ?? '',
    filter: (p.get('filter') ?? '').split(',').filter(isChip),
    sort: p.get('sort') === 'oldest' ? 'oldest' : 'newest',
  }
}

// The whole query string, '' when everything is as it opens.
export function boardSearch(at: { q: string; filter: string[]; sort: string; passage: number | null }): string {
  const parts = [
    at.q && `q=${encodeURIComponent(at.q)}`,
    at.filter.length > 0 && `filter=${at.filter.map(encodeURIComponent).join(',')}`,
    at.sort === 'oldest' && 'sort=oldest',
    at.passage !== null && `passage=${at.passage}`,
  ].filter(Boolean)
  return parts.length ? `?${parts.join('&')}` : ''
}

// The passage a citation opens: `?passage=<id>` after an item's path (spec
// decision 2). Anything but a whole number names none, and the item opens at
// the top.
export function passageOf(search: string): number | null {
  const id = new URLSearchParams(search).get('passage') ?? ''
  return /^\d+$/.test(id) ? Number(id) : null
}
