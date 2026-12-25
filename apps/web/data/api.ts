// The one client the web app uses, and what a saved item becomes on its way to
// a card.
import { createClient } from '@kothai/api'
import type { Chat, Item, ItemDetail, ItemsQuery, Space as SentSpace, TrashedItem } from '@kothai/api'
import { captureKind } from '../domain/detect.ts'
import type { Space, UIItem } from '../types'
import type { ItemsPage } from './pager'

// A session that expired, was signed out, or was ended by a new password. There
// is no sign-in screen in the app to go to: reloading lands on the server's own.
// Navigations are answered with it, so this cannot loop.
const api = createClient({
  baseUrl: '',
  fetch: async (input, init) => {
    const res = await fetch(input, init)
    if (res.status === 401) window.location.reload()
    return res
  },
})

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function mapItem(i: Item): UIItem {
  return {
    id: i.id,
    ts: Date.parse(i.createdAt) || Date.now(),
    type: i.type,
    tags: i.tags,
    category: i.category,
    summary: i.summary,
    note: i.note,
    pending: i.pending,
    fetched: i.fetched,
    url: i.url,
    host: hostOf(i.url || '') || (i.type === 'video' ? 'video' : ''),
    title: i.siteTitle || i.title,
    siteText: i.siteText || '',
    thumb: i.thumb,
    thumbRatio: i.thumbRatio,
    file: i.file,
    // Absent until there are some: what tells App to go and ask for them.
    slides: i.slides.length ? i.slides : undefined,
    siteName: i.siteName,
    ...(i.found ? { found: i.found } : {}),
    ...(i.passages ? { passages: i.passages } : {}),
  }
}

const asking = new Map<string, Promise<UIItem>>()

const mapSpace = (s: SentSpace): Space => ({ ...s, covers: s.covers.map(mapItem) })
const one = async (answer: Promise<{ item: ItemDetail }>): Promise<UIItem> => {
  const { item } = await answer
  const { problem, text, textSource, points, highlights, passages, audio } = item
  // Its passages are where it can be cited (UIItem.indexed), not what an
  // answer was given.
  const card = mapItem({ ...item, passages: undefined })
  return { ...card, problem, text, textSource, points, highlights, audio, indexed: passages }
}

// The message to show for a failed call. `byCode` maps a server code to the
// sentence for it; anything not listed falls through to the server's own
// message, then to `fallback`.
export function apiError(e: unknown, fallback: string, byCode: Record<string, string> = {}): string {
  const err = e instanceof Error ? (e as Error & { code?: string }) : null
  if (err?.code && byCode[err.code]) return byCode[err.code]
  return err?.message || fallback
}

export const API = {
  ...api,
  async items(query: ItemsQuery): Promise<ItemsPage> {
    const page = await api.items(query)
    return { ...page, items: page.items.map(mapItem) }
  },
  async similar(query: Parameters<typeof api.similar>[0]): Promise<UIItem[]> {
    return (await api.similar(query)).items.map(mapItem)
  },
  // The stage and the sidebar both ask when a citation opens an item (Cited.tsx):
  // asked again while the first is on its way, it is the same request.
  item: (id: string, passages = false): Promise<UIItem> => {
    const key = `${id} ${passages}`
    const asked = asking.get(key) ?? one(api.item(id, passages)).finally(() => asking.delete(key))
    asking.set(key, asked)
    return asked
  },
  // A lone link saves as a link, any other text as a note, a file as itself.
  // `alreadySaved` when the link was here before: `item` is then its first card.
  async save(input: string | File): Promise<{ item: UIItem; alreadySaved: boolean }> {
    const { item, alreadySaved } = await (typeof input !== 'string'
      ? api.saveFile(input, input.name)
      : api.saveItem(captureKind(input) === 'link' ? { url: input } : { text: input }))
    // Only a save-only key is answered without the card, and this app is a
    // person signed in.
    if (!item) throw new Error('Saved, but the server sent back no card.')
    // Its passages are where it can be cited, not what an answer was given.
    return { item: mapItem({ ...item, passages: undefined }), alreadySaved }
  },
  updateItem: (id: string, patch: { tags?: string[]; note?: string }) => one(api.updateItem(id, patch)),
  relabelItem: (id: string) => one(api.relabelItem(id)),
  loadSlides: (id: string) => one(api.loadSlides(id)),
  transcribe: (id: string) => one(api.transcribe(id)),
  addHighlight: (id: string, range: { start: number; end: number }) => one(api.addHighlight(id, range)),
  removeHighlight: (id: string, hid: string) => one(api.removeHighlight(id, hid)),
  removeFound: (id: string, find: number) => one(api.removeFound(id, find)),
  restoreFound: (id: string, find: number) => one(api.restoreFound(id, find)),
  async trash(): Promise<(UIItem & Pick<TrashedItem, 'deletedAt' | 'daysLeft'>)[]> {
    return (await api.trash()).items.map(i => ({ ...mapItem(i), deletedAt: i.deletedAt, daysLeft: i.daysLeft }))
  },
  async bringBack() {
    const { week, picks } = await api.bringBack()
    return { week, picks: picks.map(p => ({ ...p, item: mapItem(p.item) })) }
  },
  async nextPile(...args: Parameters<typeof api.nextPile>) {
    const { pile } = await api.nextPile(...args)
    return pile && { ...pile, items: pile.items.map(mapItem) }
  },
  chat: async (id: string): Promise<Chat> => (await api.chat(id)).chat,

  async spaces(): Promise<Space[]> {
    return (await api.spaces()).spaces.map(mapSpace)
  },
  async createSpace(...args: Parameters<typeof api.createSpace>): Promise<Space> {
    return mapSpace((await api.createSpace(...args)).space)
  },
  async updateSpace(...args: Parameters<typeof api.updateSpace>): Promise<Space> {
    return mapSpace((await api.updateSpace(...args)).space)
  },
  async addToSpace(...args: Parameters<typeof api.addToSpace>): Promise<Space> {
    return mapSpace((await api.addToSpace(...args)).space)
  },
  async removeFromSpace(...args: Parameters<typeof api.removeFromSpace>): Promise<Space> {
    return mapSpace((await api.removeFromSpace(...args)).space)
  },
}
