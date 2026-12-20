// The one client the web app uses, and what a saved item becomes on its way to
// a card.
import { createClient } from '@kothai/api'
import type { Chat, Item, ItemsQuery, Space } from '@kothai/api'
import type { Collection, UIItem } from '../types'
import type { ItemsPage } from './pager'

// A session that expired, or a server restarted with a password now set. There
// is no login screen in the app to go to: reloading lands on the server's own.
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

export function mapNote(i: Item): UIItem {
  return {
    id: i.id,
    ts: Date.parse(i.createdAt) || Date.now(),
    type: i.type,
    tags: i.tags,
    category: i.category,
    summary: i.summary,
    mindNote: i.note,
    pending: i.pending,
    metaFetched: i.fetched,
    url: i.url,
    host: hostOf(i.url || '') || (i.type === 'video' ? 'video' : ''),
    title: i.siteTitle || i.title,
    note: i.siteText || '',
    thumb: i.thumb,
    thumbRatio: i.thumbRatio,
    // Absent until there are some: what tells App to go and ask for them.
    slides: i.slides.length ? i.slides : undefined,
    siteName: i.siteName,
  }
}

const mapSpace = (s: Space): Collection => ({ ...s, covers: s.covers.map(mapNote) })
const one = async (answer: Promise<{ item: Item }>): Promise<UIItem> => mapNote((await answer).item)

// The message to show for a failed call. `byCode` maps a server code to the
// sentence for it; anything not listed falls through to the server's own
// message, then to `fallback`.
export function apiError(e: unknown, fallback: string, byCode: Record<string, string> = {}): string {
  const err = e instanceof Error ? (e as Error & { code?: string }) : null
  if (err?.code && byCode[err.code]) return byCode[err.code]
  return err?.message || fallback
}

interface Endpoint {
  providerId: string
  baseUrl: string
  apiKey: string
}

export const API = {
  ...api,
  // Throws if the service refuses the key, and answers the address to save: a
  // service can have two (see testAi). The id lets the server check a key that
  // the service's model list would take from anyone.
  async checkEndpoint({ providerId, baseUrl, apiKey }: Endpoint): Promise<string> {
    const r = await api.testAi({ providerId, baseUrl, apiKey })
    if (!r.ok) throw new Error(r.error || 'Could not reach that service.')
    return r.baseUrl || baseUrl
  },
  async items(query: ItemsQuery): Promise<ItemsPage> {
    const page = await api.items(query)
    return { ...page, items: page.items.map(mapNote) }
  },
  item: (id: string) => one(api.item(id)),
  saveItem: (url: string) => one(api.saveItem({ url })),
  updateItem: (id: string, patch: { tags?: string[]; note?: string }) => one(api.updateItem(id, patch)),
  relabelItem: (id: string) => one(api.relabelItem(id)),
  loadSlides: (id: string) => one(api.loadSlides(id)),
  chat: async (id: string): Promise<Chat> => (await api.chat(id)).chat,

  async spaces(): Promise<Collection[]> {
    return (await api.spaces()).spaces.map(mapSpace)
  },
  async createSpace(...args: Parameters<typeof api.createSpace>): Promise<Collection> {
    return mapSpace((await api.createSpace(...args)).space)
  },
  async updateSpace(...args: Parameters<typeof api.updateSpace>): Promise<Collection> {
    return mapSpace((await api.updateSpace(...args)).space)
  },
  async addToSpace(...args: Parameters<typeof api.addToSpace>): Promise<Collection> {
    return mapSpace((await api.addToSpace(...args)).space)
  },
  async removeFromSpace(...args: Parameters<typeof api.removeFromSpace>): Promise<Collection> {
    return mapSpace((await api.removeFromSpace(...args)).space)
  },
}
