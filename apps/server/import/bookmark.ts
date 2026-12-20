// The note a bookmark-style export (Pocket, Raindrop, Omnivore, mymind) becomes.
// All four carry the same five facts, so they share one derivation and differ
// only in how they parse.
import { deriveTitle, heuristicType } from '../ai/normalise.ts'
import type { NewItem } from '../core/db/items.ts'
import { clip, clipText } from './untrusted.ts'

const MAX_NOTE_LEN = 4000

// One wording for all four importers: written four times, they disagreed
// ("1 links were skipped", "it was not http(s) URL").
export const CAP_WARNING = 'item cap reached; the rest of the export was skipped'

export const refusedLinksWarning = (n: number) =>
  n === 1
    ? '1 link was skipped because it was not an http(s) URL'
    : `${n} links were skipped because they were not http(s) URLs`

// readCsv reads an unclosed quote to end of file, so the rows after it are one
// cell; without this the user saw only "fewer items" and no reason.
export const unterminatedWarning = (key: string) =>
  `${key} ends inside an unclosed quote, so its last rows may have been read as one`

export interface BookmarkItem {
  url: string
  title: string
  tags: string[]
  note: string
  // Unix seconds; 0 when the export had no usable date.
  savedAt: number
}

export function deriveBookmarkNote(item: BookmarkItem): NewItem {
  const note = clipText(item.note, MAX_NOTE_LEN)
  const title = clip(item.title)
  return {
    type: heuristicType(item.url),
    title: title || deriveTitle(item.url),
    // The export's title is often all that survives: Pocket libraries are
    // years old and many links are dead. Labelled from the address alone, a
    // dead link had this title replaced, and tags invented. As siteTitle it is
    // part of what the model reads; a live fetch still overwrites it.
    ...(title && { siteTitle: title }),
    url: item.url,
    tags: item.tags,
    createdAt: item.savedAt > 0 ? new Date(item.savedAt * 1000).toISOString() : new Date().toISOString(),
    note,
    // Tags in an export are the person's own, so labelling keeps them.
    tagsEdited: item.tags.length > 0,
  }
}
