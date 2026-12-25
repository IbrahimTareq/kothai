// What the screens pass around. What the server sends is in packages/api.
import type { Found, ItemAudio, ItemDetail, ItemType, Shown, SourcePassage, Space as SentSpace } from '@kothai/api'

export type ViewMode = 'grid4' | 'grid6' | 'grid8'
export type CaptureMode = 'store' | 'ask'

// The flattened shape the UI renders (produced by mapItem).
export interface UIItem {
  id: string
  ts: number
  type: ItemType
  tags: string[]
  category?: string
  summary?: string
  note?: string
  pending: boolean
  /** Whether link metadata has been ATTEMPTED. `pending` only says the model
   *  pass hasn't run — a note can be permanently thumbnail-less and still
   *  pending — so this is what separates "content is on its way" from "this
   *  is all the content there will be". See isAwaitingContent in Cards.tsx. */
  fetched?: boolean
  url?: string | null
  host?: string
  title?: string
  siteText?: string // what the page says of itself
  thumb?: string | null
  thumbRatio?: number | null
  file?: string | null // the original image or PDF, an address on this server
  problem?: string | null // why its PDF could not be read; only on an item fetched whole
  // What was kept of its page — an article's Markdown, or older plain text —
  // likewise only on an item fetched whole: the board's cards carry none.
  text?: string | null
  textSource?: ItemDetail['textSource']
  points?: string[]
  audio?: ItemAudio // where it plays from, and how far its transcript is; likewise
  highlights?: ItemDetail['highlights'] // text order, those no longer in the text last
  // Every passage it has now, and where: what a citation opens. Only on an
  // item fetched whole. Not `passages`, which on a source of an answer are the
  // numbered ones it was given, as the server sends them.
  indexed?: ItemDetail['passages']
  passages?: SourcePassage[]
  slides?: string[]
  found?: Found[] // what the save names; absent on a source of an answer
  siteName?: string | null
  seed?: number
  score?: number
}

export interface Category {
  id: ItemType
  label: string
  glyph: string
}

// What client-side detection infers from raw pasted text (for the detect chip).
export interface Detection {
  type: ItemType
  url: string
  host: string
}

// The passage an Ask citation opens: its id, and its words as the answer was
// given them. Ids come back: one of a removed highlight or note goes to the
// next made (008_reading.sql has no AUTOINCREMENT), so the words are what say
// it is still the passage cited (Cited.tsx). A cold link has no words.
export interface Citation {
  id: number
  text: string | null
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
  show?: Shown // `cited` is the answer, drawn as cards
  q?: string
  ts?: number // when the message was sent, for the thread's clock stamps
  stopped?: boolean // the user pressed stop before this answer finished
  failed?: boolean // `lead` is what went wrong, not an answer
  streaming?: boolean // tokens are still arriving into `lead`
}

// A space, with its tile's pictures as cards.
export interface Space extends Omit<SentSpace, 'covers'> {
  covers: UIItem[]
}
