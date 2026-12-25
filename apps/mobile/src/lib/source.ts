// Where a save came from and which card it gets: the web's rules
// (apps/web/domain/source.ts), for the parts a phone shows.
import type { Item, ItemType } from '@kothai/api'
import type { Brand, IconName } from '../ui/Icon'
import { ago } from './when.ts'

export const TYPES: { key: ItemType; one: string; many: string }[] = [
  { key: 'link', one: 'Link', many: 'Links' },
  { key: 'video', one: 'Video', many: 'Videos' },
  { key: 'image', one: 'Image', many: 'Images' },
  { key: 'pdf', one: 'PDF', many: 'PDFs' },
  { key: 'note', one: 'Note', many: 'Notes' },
  { key: 'audio', one: 'Audio', many: 'Audio' },
]
export const SOURCES = [
  { key: 'reels', label: 'Reels' },
  { key: 'igposts', label: 'Instagram posts' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'x', label: 'X' },
  { key: 'reddit', label: 'Reddit' },
  { key: 'github', label: 'GitHub' },
  { key: 'web', label: 'Web' },
]

export interface Filter {
  label: string
  type?: string
  source?: string
}

const ICONS: Record<string, IconName> = {
  link: 'link',
  video: 'play',
  image: 'photo',
  pdf: 'pdf',
  note: 'note',
  audio: 'audio',
  reels: 'Instagram',
  igposts: 'Instagram',
  tiktok: 'TikTok',
  x: 'X',
  reddit: 'Reddit',
  github: 'GitHub',
  web: 'web',
}
/** None for a kind this app has not heard of yet. */
export const filterIcon = ({ type, source }: Filter): IconName | undefined => ICONS[source ?? type ?? '']

// Only what the library holds, so no chip opens an empty list. The chosen one
// always stays: a search can empty it, and it must still be there to turn off.
export function filters(facets: { types: Record<string, number>; sources: Record<string, number> }, on?: Filter) {
  const list: Filter[] = [
    ...TYPES.filter(t => facets.types[t.key]).map(t => ({ label: t.many, type: t.key as string })),
    ...SOURCES.filter(s => facets.sources[s.key]).map(s => ({ label: s.label, source: s.key })),
  ]
  if (on && !list.some(f => f.type === on.type && f.source === on.source)) list.unshift(on)
  return list
}

const BRANDS: [RegExp, Brand][] = [
  [/(^|\.)github\.com$/, 'GitHub'],
  [/(^|\.)(twitter|x)\.com$/, 'X'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
]
const MEDIA: (Brand | undefined)[] = ['YouTube', 'Instagram', 'TikTok']

export function hostOf(url: string | null): string {
  return (
    /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i
      .exec(url ?? '')?.[1]
      .toLowerCase()
      .replace(/^www\./, '') ?? ''
  )
}
export const brandOf = (item: Item) => BRANDS.find(([re]) => re.test(hostOf(item.url)))?.[1]

export function sourceLabel(item: Item): string {
  if (!item.url) return TYPES.find(t => t.key === item.type)?.one ?? 'Saved'
  return brandOf(item) ?? item.siteName ?? hostOf(item.url)
}

// "Saved a year ago from Instagram". What was made here is from nowhere.
export const savedFrom = (item: Item, now?: number) =>
  `Saved ${ago(item.createdAt, now)}${item.url ? ` from ${sourceLabel(item)}` : ''}`

// Its picture is the thing saved, and its title only a caption.
export const isMediaFirst = (item: Item) =>
  item.type === 'video' || item.type === 'image' || MEDIA.includes(brandOf(item))

// `pending` alone is not the test: a link with no picture stays pending until a
// model has read it, and would look as if it were loading for good.
export const isAwaitingContent = (item: Item) => item.pending && !item.fetched && !item.thumb

// "Instagram app" for a button that leaves Kothai.
export const opensIn = (item: Item) => brandOf(item) ?? 'the original'
