// A transcript as short passages to read. It is stored in stretches of 30 to 60
// seconds (packages/api/src/transcript.ts), which on a phone were slabs of
// fifteen lines, with only the time over each to press.
import { parseMarkdown } from '@kothai/api/markdown'
import { paragraphsOf } from '@kothai/api/transcript'

export interface Passage {
  at: number // where it starts in the stored text
  parts: { text: string; at: number }[] // its words, by where each run of them stands there
  seconds: number | null // when it was said; null for a line nobody said
  opens: boolean // a stretch, whose time is known and not worked out
}

const ENOUGH = 160
const MOST = 320 // for captions with no full stops
const SENTENCE_END = /[.!?…。！？؟۔।]["'”’»)]*$/
// Characters a second: as most people speak, and as slowly as anyone does. A
// stretch with a long silence in it is not spread over the silence.
const USUAL = 15
const SLOWEST = 8

export function passagesOf(text: string): Passage[] {
  const times = paragraphsOf(text)
  return parseMarkdown(text).flatMap(b => {
    if (b.kind !== 'p') return [] // nothing else is ever written in one
    const spans = b.spans.flatMap(s => (s.kind === 'text' ? [{ text: s.text, at: s.at }] : []))
    if (!spans.length) return []
    const n = times.findIndex(t => t.at === spans[0].at)
    const began = times[n]
    if (began) {
      const skip = spans[0].text.indexOf('] ') + 2
      spans[0] = { text: spans[0].text.slice(skip), at: spans[0].at + skip }
    }
    const cut: { parts: Passage['parts']; before: number }[] = []
    let open: (typeof cut)[number] | null = null
    let length = 0
    let read = 0
    for (const span of spans)
      for (const { 0: word, index } of span.text.matchAll(/\s*\S+\s*/g)) {
        // How captions write that someone else speaks.
        const turn = word.trim() === '>>'
        if (turn) open = null
        else {
          if (!open) {
            open = { parts: [], before: read }
            cut.push(open)
            length = 0
          }
          const last = open.parts[open.parts.length - 1]
          const at = span.at + index
          if (last && last.at + last.text.length === at) last.text += word
          else open.parts.push({ text: word, at })
          length += word.length
          if (length >= MOST || (length >= ENOUGH && SENTENCE_END.test(word.trim()))) open = null
        }
        read += word.length
      }
    const lasts = Math.min(
      (times[n + 1]?.seconds ?? Infinity) - (began?.seconds ?? 0),
      read / (times[n + 1] ? SLOWEST : USUAL),
    )
    return cut.map(({ parts, before }, i) => ({
      at: parts[0].at,
      parts,
      seconds: began ? Math.floor(began.seconds + (before / read) * lasts) : null,
      opens: !!began && i === 0,
    }))
  })
}

/** The one being said at that second. */
export const saidAt = (passages: Passage[], now: number | null): Passage | undefined =>
  now === null ? undefined : passages.findLast(p => p.seconds !== null && p.seconds <= now)
