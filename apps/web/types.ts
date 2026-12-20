// Shared domain types for the Kothai client.
// Its server-side counterpart is apps/server/types.ts. The duplication is
// deliberate — see the note there.

// The types the server persists and the UI renders. Kothai saves links only;
// a video is a link the classifier recognised as one.
export type NoteType = 'link' | 'video'

export type ViewMode = 'grid4' | 'grid6' | 'grid8'
export type CaptureMode = 'store' | 'ask'

// A note as returned by the server (embeddings are stripped before transport).
export interface ServerNote {
  id: string
  createdAt: string
  type: NoteType
  category: string
  title: string
  summary: string
  tags: string[]
  content: string
  url: string | null
  account?: string | null
  mindNote?: string
  pending?: boolean
  metaFetched?: boolean
  siteTitle?: string | null
  siteDesc?: string | null
  siteName?: string | null
  thumb?: string | null
  thumbRatio?: number | null // width / height of `thumb`; see Cards.tsx's shape()
  // Local paths to an Instagram carousel's slides, in post order. Absent until
  // the item has been opened once (slides are fetched lazily) and for any post
  // that turned out to be a single image.
  slides?: string[]
  score?: number
}

// The flattened shape the UI renders (produced by mapNote).
export interface UIItem {
  id: string
  ts: number
  type: NoteType
  tags: string[]
  category?: string
  summary?: string
  mindNote?: string
  pending: boolean
  /** Whether link metadata has been ATTEMPTED. `pending` only says the model
   *  pass hasn't run — a note can be permanently thumbnail-less and still
   *  pending — so this is what separates "content is on its way" from "this
   *  is all the content there will be". See isAwaitingContent in Cards.tsx. */
  metaFetched?: boolean
  url?: string | null
  host?: string
  title?: string
  note?: string
  thumb?: string | null
  thumbRatio?: number | null
  slides?: string[]
  siteName?: string | null
  seed?: number
  score?: number
}

export interface Category {
  id: NoteType
  label: string
  glyph: string
}

// What client-side detection infers from raw pasted text (for the detect chip).
export interface Detection {
  type: NoteType
  url: string
  host: string
}

export interface ChatSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  questions: number
}

export interface ChatMessage {
  ts?: string
  role: 'user' | 'ai'
  text?: string
  image?: string | null
  sources?: ServerNote[]
  cited?: UIItem[]
}

export interface Chat {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messages: ChatMessage[]
}

// A single message rendered in the live Ask thread.
export interface ThreadMsg {
  role: 'user' | 'ai'
  // Stable slot id for an answer that is still in flight, so the reply is
  // written back to the bubble that asked for it rather than to whatever
  // happens to be last in the thread.
  id?: string
  text?: string
  img?: string | null
  pending?: boolean
  lead?: string
  cited?: UIItem[]
  q?: string
  ts?: number // when the message was sent, for the thread's clock stamps
  stopped?: boolean // the user pressed stop before this answer finished
  streaming?: boolean // tokens are still arriving into `lead`
}

export interface Collection {
  id: string
  createdAt: string
  name: string
  description?: string // what the space is for; absent until written
  parentId?: string // the space this one sits in; absent at the top level
  tags: string[] // smart rule; [] = pure manual collection
  itemIds: string[] // membership, newest-first
  removedIds: string[]
  count: number // resolved by the server (= itemIds.length)
  covers?: UIItem[] // tile preview — first few members, newest-first; absent on endpoints that don't join it
  canvas?: CanvasDoc // the space's freeform board; absent until first saved
}

// PATCH /api/collections/:id — every field optional. parentId null moves the
// space to the top level; canvas null clears its board.
export type CollectionPatch = {
  name?: string
  description?: string
  tags?: string[]
  canvas?: CanvasDoc | null
  parentId?: string | null
}

// ── Space canvas ────────────────────────────────────────────────────────────
// JSON Canvas (jsoncanvas.org) shape with one extension: an `item` node is a
// member card. Coordinates are absolute canvas pixels; a node sits inside a
// frame (`group`) when its centre lies inside the frame's rectangle.
export type CanvasSide = 'top' | 'right' | 'bottom' | 'left'
interface CanvasNodeBase {
  id: string
  x: number
  y: number
  width: number
  height: number
}
export type CanvasItemNode = CanvasNodeBase & { type: 'item'; itemId: string }
export type CanvasTextNode = CanvasNodeBase & { type: 'text'; text: string }
export type CanvasGroupNode = CanvasNodeBase & { type: 'group'; label?: string }
export type CanvasNode = CanvasItemNode | CanvasTextNode | CanvasGroupNode
export interface CanvasEdge {
  id: string
  fromNode: string
  toNode: string
  fromSide?: CanvasSide
  toSide?: CanvasSide
}
export interface CanvasDoc {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}
