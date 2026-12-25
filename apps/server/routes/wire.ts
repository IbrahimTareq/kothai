// What the stores hold, turned into what /api/v1 sends. A picture leaves as an
// address by id, never as the name of a file on this machine.
import type { Chat as WireChat, Item as WireItem, ItemDetail, Space } from '@kothai/api'
import type { Chat, Source } from '../core/db/chats.ts'
import type { Item, ItemCard, StoredFile } from '../core/db/items.ts'
import type { SpaceWithCovers } from '../core/db/spaces.ts'
import { audioOf } from '../understand/audio.ts'
import { extractInput } from '../understand/extract-input.ts'

const fileAt = (f: StoredFile | null): string | null => f && `/api/v1/files/${f.id}`

// An item as a chat quoted it. Nothing is still on its way to a quotation.
const quoted = (i: Source): WireItem => ({
  id: i.id,
  type: i.type,
  url: i.url,
  title: i.title,
  siteTitle: i.siteTitle,
  summary: i.summary,
  category: i.category,
  note: i.note,
  tags: i.tags,
  account: i.account,
  siteText: i.siteText,
  siteName: i.siteName,
  thumb: fileAt(i.thumb),
  thumbRatio: i.thumb?.ratio ?? null,
  slides: i.slides.map(s => `/api/v1/files/${s.id}`),
  file: null, // a chat keeps the picture it quoted, not the file
  createdAt: i.createdAt,
  pending: false,
  fetched: true,
  ...(i.score === undefined ? {} : { score: i.score }),
  ...(i.passages ? { passages: i.passages } : {}),
})

export const toItem = (i: ItemCard): WireItem => ({
  ...quoted(i),
  file: fileAt(i.original),
  found: i.found.map(({ id, kind, name, city, details: { poster, ...details } }) => ({
    id,
    kind,
    name,
    city,
    details: poster ? { ...details, poster: `/api/v1/files/${poster}` } : details,
  })),
  pending: i.pending,
  // "Attempted", not "succeeded": it is what tells a card there is nothing
  // more to wait for.
  fetched: i.fetchedAt !== null || i.fetchTries > 0,
})

export const toDetail = (i: Item): ItemDetail => ({
  ...toItem(i),
  text: i.content?.text ?? null,
  textSource: i.content?.source ?? null,
  imageText: i.imageText,
  tagsEdited: i.tagsEdited,
  importedAt: i.importedAt,
  problem: i.problem,
  glanced: i.extractedAt === null && i.glancedAt !== null,
  unread: i.extractedAt === null && extractInput(i, []).pictures.length > 0,
  points: i.points ? i.points.split('\n') : [],
  highlights: i.highlights,
  audio: audioOf(i),
})

export const toSpace = ({ covers, ...space }: SpaceWithCovers): Space => ({ ...space, covers: covers.map(toItem) })

export const toChat = ({ messages, itemId: _, ...chat }: Chat): WireChat => ({
  ...chat,
  messages: messages.map(m =>
    m.role === 'user'
      ? { role: m.role, text: m.text, createdAt: m.createdAt, image: fileAt(m.image) }
      : {
          role: m.role,
          text: m.text,
          createdAt: m.createdAt,
          ...(m.show ? { show: m.show } : {}),
          sources: m.sources.map(s => ({ ...quoted(s), ...(s.typed ? { text: s.typed } : {}) })),
        },
  ),
})
