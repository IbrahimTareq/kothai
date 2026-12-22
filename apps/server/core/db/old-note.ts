// What a note from the old library means in the new one. Read by the code that
// writes it and by the code that checks what was written.
import { basename } from 'node:path'
import { heuristicType, stripThinking } from '../../ai/normalise.ts'
import { isInstagramPost } from '../../links/instagram.ts'
import { youtubeVideoId } from '../../links/youtube.ts'
import type { Item } from './items.ts'
import type { OldNote } from './old-format.ts'

// An import used to keep the poster only inside the title it made up. 1.4 read
// it back out every time it started.
const TITLE_ACCOUNT = /^@(\S+) · (?:Reel|Post)$/

export const fileName = (p: string): string => basename(p)

// What a vision model saw. Up to 1.4.0 that went in `description` for an image
// someone pasted, and was also added to the end of what they had typed.
export const seenIn = (n: OldNote): string =>
  [n.thumbDescription, n.description].filter(Boolean).map(stripThinking).join('\n')

export function typedText(n: OldNote): string {
  let text = n.content && n.content !== n.url ? n.content : ''
  while (n.description && text.endsWith(n.description)) text = text.slice(0, -n.description.length).trimEnd()
  return text
}
export const accountOf = (n: OldNote): string | null => n.account || TITLE_ACCOUNT.exec(n.title ?? '')?.[1] || null
// Notes from before Kothai saved links only could be of type "image" or
// "text". They take the type a fresh save of the same thing gets.
export const typeOf = (n: OldNote) =>
  n.type === 'link' || n.type === 'video' ? n.type : heuristicType(n.url || n.content || '')
// A pasted image from those days is the item's picture.
export const pictures = (n: OldNote) => {
  const [thumb, ...rest] = [n.thumb, n.image].filter(p => typeof p === 'string' && p !== '')
  return { thumb: thumb ? fileName(thumb) : null, slides: [...rest, ...(n.slides ?? [])].map(p => fileName(String(p))) }
}
const captionsOf = (n: OldNote) => youtubeVideoId(n.url ?? '') !== null

// A YouTube video that has neither a transcript nor the mark saying it was
// asked for one is fetched again.
export const wasFetched = (n: OldNote): boolean =>
  Boolean(n.metaFetched) && !(captionsOf(n) && !n.article && !n.ai?.captions)
// An Instagram caption that arrived after the post was labelled, and that it
// was never labelled again from: what it has came from the bare address.
export const wasLabelled = (n: OldNote): boolean =>
  Boolean(n.ai?.classify) && !(isInstagramPost(n.url ?? '') && (n.siteTitle || n.siteDesc) && !n.ai?.igReclassified)

// One text per item: what was typed and the article fetched for it are joined.
export function contentOf(n: OldNote): Item['content'] {
  const typed = typedText(n)
  if (typed) return { source: 'typed', text: [typed, n.article].filter(Boolean).join('\n\n') }
  return n.article ? { source: captionsOf(n) ? 'captions' : 'page', text: n.article } : null
}
