// What was found in a save: places, recipes, films, books and products. How each
// reads on a card is said here once, for the web and the phone alike.

export type FoundKind = 'place' | 'recipe' | 'film' | 'book' | 'product' | 'link'

// Which of these a find has depends on its kind, and each may be missing.
export interface FoundDetails {
  area?: string
  region?: string // a state or province
  country?: string
  address?: string
  what?: string
  ingredients?: string[]
  steps?: string[]
  year?: string
  director?: string
  author?: string
  brand?: string
  url?: string // a link's, only when the post shows it
  // A film's, where the server could look it up.
  imdb?: string // tt…
  rating?: string // out of ten
  plot?: string
  poster?: string // a picture on the server
}

export interface Found {
  id: number
  kind: FoundKind
  name: string
  city: string | null // places only
  details: FoundDetails
}

// Kinds in the order the post first gives them, and each one's finds in its order.
export function findsByKind(finds: Found[] = []): { kind: FoundKind; title: string; finds: Found[] }[] {
  const kinds = [...new Set(finds.map(f => f.kind))]
  return kinds.map(kind => {
    const own = finds.filter(f => f.kind === kind)
    return { kind, title: `${own.length} ${kind}${own.length === 1 ? '' : 's'}`, finds: own }
  })
}

/** "7 places · 1 recipe", for a tile; '' for none. */
export const findsLine = (finds?: Found[]): string =>
  findsByKind(finds)
    .map(g => g.title)
    .join(' · ')

// Each once: a post about Singapore gives the area, the city and the country
// the same name.
const once = (parts: (string | null | undefined)[]) => [...new Set(parts.filter(Boolean))]

/** What follows a find's name on its line; '' when nothing is known, and for a
 * recipe, which opens to show what it holds. */
export function aboutFind({ kind, city, details: d }: Found): string {
  const parts = {
    // Nobody needs telling that Paris is in France.
    place: [d.what, d.area, city, city || d.area ? null : (d.region ?? d.country)],
    recipe: [],
    film: [d.year, d.director, d.rating && `IMDb ${d.rating}`],
    book: [d.author],
    product: [d.brand, d.what],
    link: [d.what],
  }[kind]
  return once(parts).join(' · ')
}

/** Google Maps' own search link: it needs no key, and opens the app on a phone.
 * With what the place is: "Altona" alone was the suburb, not its railway. */
export const mapsUrl = ({ name, city, details: d }: Found): string =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: once([[name, d.what].filter(Boolean).join(' '), d.area, city, d.region, d.country]).join(', ') })}`

/** Where a link goes: the address the post showed, or a search for it by name.
 * One is never made up: a guessed address can be somebody else's. A film goes to
 * its page on IMDb, or a search there when it was not looked up. */
export function linkOf({ kind, name, details: d }: Found): { url: string; host: string | null } {
  if (kind === 'film') {
    const path = d.imdb ? `title/${d.imdb}/` : `find/?${new URLSearchParams({ q: once([name, d.year]).join(' ') })}`
    return { url: `https://www.imdb.com/${path}`, host: 'IMDb' }
  }
  const at = d.url && URL.parse(d.url)
  if (at && /^https?:$/.test(at.protocol)) return { url: at.href, host: at.hostname.replace(/^www\./, '') }
  const q = [name, d.what].filter(Boolean).join(' ')
  return { url: `https://www.google.com/search?${new URLSearchParams({ q })}`, host: null }
}
