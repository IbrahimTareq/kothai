import type { ItemType } from '@kothai/api'
import type { Category } from '../types'

// Category registry. `core` and `ask` are modes, not storable types. Written
// out rather than cast from a list: a cast let ItemType gain image, pdf and
// note with no entry here, and `CAT[it.type].label` threw on a cited note.
// Labels are plural; a card drops the trailing "s" for one item.
export const CAT: Record<ItemType, Category> = {
  link: { id: 'link', label: 'Links', glyph: 'link' },
  video: { id: 'video', label: 'Videos', glyph: 'video' },
  image: { id: 'image', label: 'Images', glyph: 'image' },
  pdf: { id: 'pdf', label: 'PDFs', glyph: 'article' },
  note: { id: 'note', label: 'Notes', glyph: 'edit' },
  audio: { id: 'audio', label: 'Audio', glyph: 'audio' },
}

export const CATEGORIES: Category[] = Object.values(CAT)
