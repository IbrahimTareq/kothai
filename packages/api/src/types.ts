// What /api/v1 answers. Server and clients both import these as types only, so a drift between them is a typecheck error rather than a field that
// silently reads undefined on a phone.
import type { Found } from './found.ts'

export const API_VERSION = 1

export interface ApiError {
  error: string
  code: string
}

export interface Info {
  apiVersion: number
  minClientVersion: number
  signIn: 'password'[]
  setupNeeded: boolean // nobody has created the account yet
  cloud: boolean
}

// A video is a link recognised as one. An image, a PDF or audio is a file
// saved as it is; a note is the person's own text, with no link.
export type ItemType = 'link' | 'video' | 'image' | 'pdf' | 'note' | 'audio'

// A saved thing, as a list or a card shows it.
export interface Item {
  id: string
  type: ItemType
  url: string | null
  title: string
  summary: string
  category: string
  note: string // the person's own words about it
  tags: string[]
  account: string | null
  // What the page says of itself.
  siteTitle: string | null
  siteText: string | null
  siteName: string | null
  // Pictures are addresses on this server. They need the same sign-in as
  // everything else.
  thumb: string | null
  thumbRatio: number | null // width over height, so a card holds its shape before it loads
  slides: string[] // an Instagram carousel, in order, empty until the item is opened once; or the pages of a PDF that is all pictures
  file: string | null // the original image, PDF or audio, an address on this server
  createdAt: string
  pending: boolean // work a person is waiting to see is still on its way
  // Whether its page has been ATTEMPTED. `pending` covers the AI steps too, so
  // this is what separates "a picture is on its way" from "there is none".
  fetched: boolean
  score?: number // how well it matched, on the sources of an answer
  passages?: SourcePassage[] // what an answer was given of it; absent in chats from before passages were cited
  found?: Found[] // absent on the sources of an answer, and from an older server
}

// Deleted, and kept for 30 days.
export type TrashedItem = Item & { deletedAt: string; daysLeft: number }

// Old saves of one topic, to keep or let go, oldest first. `topic` is null for
// the pool of topics too small for a pile of their own, and `total` counts every
// old save of the topic, not only those dealt here.
export interface Pile {
  topic: string | null
  total: number
  items: Item[]
}

// A piece of an item that search reads, and where it is.
export interface Passage {
  id: number
  kind: string
  text: string
  at: number | null // where it starts in the item's stored text; body passages only
  page: number | null // a PDF's, from 1
  foundId: number | null
}

// A passage an answer was given, under the number the answer cites it by. Kept
// in the chat as it was, so the answer still opens what it was written from
// after the item is edited.
export interface SourcePassage extends Passage {
  n: number
}

// In types.ts and not a file of its own: index.ts re-exporting one would count
// as a second export against the shape ratchet (scripts/lint-shape.ts).
// What each bracket number in an answer opens. An answer cites passages by the
// numbers they carry. One from before passages were cited numbered its items,
// [n] for the nth source, and has no passage to open.
// Generic so the web app's own shape of an item passes through it.
export function citeTable<T extends Pick<Item, 'passages'>>(
  sources: T[],
): Map<number, { item: T; passage: SourcePassage | null }> {
  const table = new Map<number, { item: T; passage: SourcePassage | null }>()
  for (const [i, item] of sources.entries()) {
    if (!item.passages) table.set(i + 1, { item, passage: null })
    else for (const passage of item.passages) table.set(passage.n, { item, passage })
  }
  return table
}

// One item in full: what its own page shows, and what an export holds. Its
// passages, only when asked for (`GET /items/:id?passages=1`), are every one
// it has now, numbered by nothing: a citation names one by id and finds it
// here (`?passage=` on the web, /item/<id>?passage= from MCP).
export interface ItemDetail extends Omit<Item, 'passages'> {
  passages?: Passage[]
  text: string | null
  // 'typed' is the person's own, from before Kothai saved links only.
  textSource: 'page' | 'captions' | 'typed' | 'article' | 'file' | 'transcript' | null
  imageText: string | null // what a model saw in the picture
  tagsEdited: boolean
  importedAt: string | null
  // Why its PDF could not be read, in words for the person. Gone once it is
  // tried again.
  problem: string | null
  // It has pictures no model has read: `POST /items/:id/look` has one read them.
  // Absent from an older server.
  unread?: boolean
  glanced?: boolean // read by itself, from its words and cover: its video may name more
  points: string[] // key points; empty when there are none
  highlights: Highlight[]
  audio?: ItemAudio // absent from an older server
}

// The audio of a podcast episode or an audio file, and how far its transcript
// is. `ask` waits for the person's word: `costUsd` is what it would cost, null
// when nobody knows. `off`: no speech model is connected.
export interface ItemAudio {
  src: string | null // where it plays from
  seconds: number | null
  state: 'none' | 'waiting' | 'ask' | 'off' | 'failed' | 'done'
  note: string | null // to show the person as it is
  costUsd: number | null
}

// A marked passage. `start` and `end` are offsets into `text`.
export interface Highlight {
  id: string
  quote: string
  start: number | null // null, as `end` is: the quote is no longer in the text
  end: number | null
  page: number | null // PDFs only
}

// What a save answers. `alreadySaved` when the client's id for it was seen
// before, or the link was already saved: `item` is then that card. `item` only
// for a caller allowed to read the library.
export interface Saved {
  id: string
  alreadySaved: boolean
  item?: ItemDetail
}

// Counts of everything the search matches, whatever type or source is picked.
export interface Facets {
  types: Record<string, number>
  sources: Record<string, number>
}

// What each filter could be set to, and how many saves that would leave with the
// others as they are. One that would leave none is not there.
export interface Choices {
  types: Record<string, number>
  sources: Record<string, number>
  when: Record<string, number> // years, and the months of each: "2025", "2025-03"
  tags: { tag: string; count: number }[] // the most used in what is left, or those that match `find`
}

export interface ItemsPage {
  items: Item[]
  next: string | null
  // With the first page only. `since` is where to start asking for changes.
  first?: { total: number; facets: Facets; pending: number; since: string; choices?: Choices }
}

// What a search found by meaning and not by its words, best first: at most 24.
// Asked apart from the exact list, which may hold some of them by the time both
// are in.
export interface SimilarPage {
  items: Item[]
}

export interface ItemsQuery {
  q?: string
  type?: string // one or several, comma separated
  source?: string
  when?: string // a year or a month, as "2025" or "2025-03"
  tag?: string // one or several, comma separated: a save has them all
  choices?: 1 // `first.choices` too
  find?: string // the tags in it: those with this in them
  space?: string
  sort?: string // 'oldest', or newest first
  exclude?: string // ids to leave out of the page and its counts
  cursor?: string
  limit?: number
}

// resync: the place asked about cannot be answered from. Load everything again.
export type Changes =
  | { resync: true; cursor: string }
  | {
      resync?: false
      cursor: string
      items: Item[]
      deleted: string[]
      pending: number
      spacesChanged: boolean
    }

export interface Space {
  id: string
  name: string
  createdAt: string
  description?: string // absent until written
  parentId?: string // absent at the top level
  tags: string[] // an item with any of these is added by itself; empty for none
  itemIds: string[] // newest first
  removedIds: string[] // taken out by hand, so never added by a tag again
  auto: boolean // Kothai sorts new saves into it
  count: number
  covers: Item[] // the newest few, for a tile
  canvas?: CanvasDoc // absent until first saved
}

// The last press of "Sort my saves", or what it is doing.
export interface SpaceSort {
  state: 'running' | 'done' | 'failed' | 'undone'
  at: string // when it was asked for
  done: number // saves judged so far, of `total`
  total: number
  left: number // that fit nowhere, once done
  undo: boolean // whether there is a press to take back: this one, or the one before
  spaces: { id: string; name: string; made: boolean; count: number }[] // the fullest first
  error?: string
}

export interface ChatSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  questions: number
  // The one save it is about; null for a chat about everything, and once that
  // save is gone. Absent from an older server.
  item?: { id: string; title: string } | null
}

export interface ChatsPage {
  chats: ChatSummary[]
  next: string | null
  total: number
}

export type ChatMessage = { text: string; createdAt: string | null } & (
  | { role: 'user'; image: string | null }
  // `text` is what the person typed, for an item from before Kothai saved links
  // only: once that is deleted, this is the one copy left.
  | { role: 'ai'; sources: (Item & { text?: string })[]; show?: Shown }
)

export interface Chat extends Omit<ChatSummary, 'questions'> {
  messages: ChatMessage[]
}

// On an answer whose saves are the answer: its `sources`, in order, to be drawn
// as cards. `all` is the search that finds the rest, when there are more.
export interface Shown {
  all: { q: string; total: number } | null
  did?: Did
}

// What Ask did to the saves it was told to file, to be undone by its id.
export interface Did {
  id: string
  // `made`: the space is new.
  spaces: { id: string; name: string; made: boolean; count: number }[]
  tags: { tag: string; count: number }[]
  undone?: boolean
}

export interface Answer {
  answer: string
  sources: Item[]
  show?: Shown
  chatId: string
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

// ---- access and work ---------------------------------------------------------

// A named key, for a Shortcut, a script or the phone. `save` keys can only save
// links; `full` keys can do anything a signed-in browser can; `mcp` keys reach
// only the assistant connector, POST /mcp.
export type KeyScope = 'save' | 'full' | 'mcp'
export interface Key {
  id: string
  name: string
  scope: KeyScope
  createdAt: string
  lastUsedAt: string | null // to the hour
}
// Only the answer that creates a key carries the key itself.
export interface NewKey {
  key: Key
  token: string
}
// A one-time code that a phone swaps for a key of its own.
export interface PhoneCode {
  code: string
}

// Background work left and failed, and what was saved
// before that no AI model has read (`count`), with what reading it would take.
// An estimate is null until the model has run here.
export interface Jobs {
  count: number
  waiting: number
  running: number
  failed: number
  estimate: { costUsd: number | null; minutes: number | null }
  // Saves from before Kothai listed the places and links in one, never read for it.
  old?: number
  oldEstimate?: { costUsd: number | null; minutes: number | null }
}

// Where AI time and money went. A null count means the endpoint did not report
// it, which is not the same as zero.
export interface UsageGroup {
  key: string
  calls: number
  failed: number
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  costUsd: number | null
  costUnknownCalls: number
  ms: number
}
export interface Usage {
  days: number
  totals: UsageGroup
  byStep: UsageGroup[]
  byTrigger: UsageGroup[]
}

// What apps/server/backups.ts keeps in data/backups.
export interface Backups {
  enabled: boolean
  files: { name: string; kind: 'daily' | 'before-restore' | 'before-merge'; at: string; size: number }[]
  failure: { at: string; error: string } | null
}

export interface ImportResult {
  importer: string
  imported: number
  skipped: number
  failed: number
  spaces: number
  warnings: string[]
}

export interface RestoreResult {
  restored: { items: number; spaces: number; chats: number }
  savedAs: string
}

export interface WipeResult {
  cleared: { items: number; spaces: number; chats: number; tags: number }
}
