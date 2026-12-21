// Client-side type detection for the capture box's "detect chip". The server
// re-classifies authoritatively on save (see apps/server/ai/normalise.ts
// heuristicType).
//
// Only a bare http(s) link is detected — the same test as the server's
// isLikelyUrl. Anything looser ("example.com", a link with words round it)
// would light the chip and enable Save for input the server then refuses.
import type { Detection } from '../types'

export function detectType(raw: string): Detection | null {
  const url = (raw || '').trim()
  if (!/^https?:\/\/\S+$/i.test(url)) return null
  let host = ''
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    host = url
  }
  if (/(youtube\.com|youtu\.be|vimeo\.com|\.mp4|\.mov|\.webm)/i.test(url)) return { type: 'video', url, host }
  return { type: 'link', url, host }
}

// What the capture box saves text as. Only what detectType reads as a link is
// one: anything else written, a link with words round it included, is a note,
// so nothing typed is refused.
export function captureKind(text: string): 'link' | 'note' | null {
  if (!text.trim()) return null
  return detectType(text) ? 'link' : 'note'
}

// Whether Enter in the capture box saves. It saved whatever was typed, so a
// note could never have a second line: in a note Enter is a new line and
// Cmd/Ctrl+Enter saves. A lone link has no second line to write.
export function enterSaves(text: string, key: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
  if (key.metaKey || key.ctrlKey) return true
  return !key.shiftKey && captureKind(text) !== 'note'
}
