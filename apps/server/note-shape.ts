// Items as the web app and /api/v1 still receive them: "notes", in the shape
// from before the new database. Deleted when the API changes (Phase 1, piece
// 4).
import type { Chat, Source } from './core/db/chats.ts'
import type { Item, ItemCard, StoredFile } from './core/db/items.ts'
import type { SpaceWithCovers } from './core/db/spaces.ts'
import type { ServerNote } from './types.ts'

const webPath = (f: StoredFile | null): string | null => f && `/uploads/${f.name}`

// What a card and an item quoted in a chat have in common.
const shared = (i: Source): ServerNote => ({
  id: i.id,
  createdAt: i.createdAt,
  type: i.type,
  category: i.category,
  title: i.title,
  summary: i.summary,
  tags: i.tags,
  content: i.typed ?? i.url ?? '',
  url: i.url,
  account: i.account,
  ...(i.note ? { mindNote: i.note } : {}),
  siteTitle: i.siteTitle,
  siteDesc: i.siteText,
  siteName: i.siteName,
  thumb: webPath(i.thumb),
  thumbRatio: i.thumb?.ratio ?? null,
  ...(i.slides.length ? { slides: i.slides.map(s => `/uploads/${s.name}`) } : {}),
  ...(i.score === undefined ? {} : { score: i.score }),
})

export const toCard = (i: ItemCard): ServerNote => ({
  ...shared(i),
  pending: i.pending,
  // "Attempted", not "succeeded": it is what tells a card there is nothing
  // more to wait for.
  metaFetched: i.fetchedAt !== null || i.fetchTries > 0,
})

// One item in full: for the answer model, and for the export.
export type FullNote = ServerNote & {
  article: string | null
  thumbDescription: string | null
  tagsEdited: boolean
  importedAt: string | null
}
export const toNote = (i: Item): FullNote => ({
  ...toCard(i),
  article: i.content && i.content.source !== 'typed' ? i.content.text : null,
  thumbDescription: i.imageText,
  tagsEdited: i.tagsEdited,
  importedAt: i.importedAt,
})

export const toCollection = ({ covers, ...space }: SpaceWithCovers) => ({ ...space, covers: covers.map(toCard) })

export const toChat = ({ messages, ...chat }: Chat) => ({
  ...chat,
  messages: messages.map(m => ({
    ...(m.createdAt ? { ts: m.createdAt } : {}),
    role: m.role,
    text: m.text,
    ...(m.role === 'user' ? { image: m.image && `/uploads/${m.image}` } : { sources: m.sources.map(shared) }),
  })),
})
