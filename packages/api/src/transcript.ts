// transcript.ts — what was said in a video or an episode, as the item's stored
// text: Markdown, one paragraph per stretch of speech, each opening with its
// time ("[12:34] …"). So passages, search, highlights and Ask read it as they
// read an article, and a time is read back out of the text here.
//
// Pure, for the server, the web and the phone alike.

/** Something said, and when it began, in seconds. */
export interface Speech {
  at: number
  text: string
}

const MIN_SECONDS = 30
const MAX_SECONDS = 60
// About 200,000 characters. Past it, a stream left running for a day would be
// one item's text.
const KEPT_SECONDS = 4 * 3600

// The time that opens a paragraph. Speech is escaped, so a "[12:34]" somebody
// read out is stored as "\[12:34\]" and never matches.
const TIME = /^\[(?:(\d+):)?(\d{1,2}):(\d{2})\] /gm
const SENTENCE_END = /[.!?…。！？؟۔।]["'”’»)]*$/

export function stamp(seconds: number): string {
  const s = Math.floor(seconds)
  const two = (n: number) => String(n).padStart(2, '0')
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60]
  return h ? `[${h}:${two(m)}:${two(s % 60)}]` : `[${m}:${two(s % 60)}]`
}

// What parseInline (markdown.ts) could read as more than words. A paragraph
// opens with its time, so nothing in it can be a heading or a list.
const literal = (said: string): string => said.replace(/[\\`*[\]]/g, '\\$&')

/** `parts` in order, joined into paragraphs of 30 to 60 seconds: one ends at
 * the first sentence end past 30, or before the part that would take it past
 * 60. '' when nothing was said. */
export function transcriptOf(parts: Speech[]): string {
  const said = parts.map(p => ({ at: p.at, text: p.text.replace(/\s+/g, ' ').trim() }))
  const kept = said.filter(p => p.text && p.at < KEPT_SECONDS)
  const out: { at: number; words: string[] }[] = []
  for (const [i, { at, text }] of kept.entries()) {
    const open = out[out.length - 1]
    const last = kept[i - 1]
    // A part is taken to last until the next one, and the last one as long as
    // the one before it.
    const end = kept[i + 1]?.at ?? at + at - (last?.at ?? at)
    const length = open ? at - open.at : MAX_SECONDS
    const full =
      length >= MAX_SECONDS ||
      (open && length >= MIN_SECONDS && (SENTENCE_END.test(last.text) || end - open.at > MAX_SECONDS))
    if (full) out.push({ at, words: [text] })
    else open?.words.push(text)
  }
  const paragraphs = out.map(p => `${stamp(p.at)} ${literal(p.words.join(' '))}`)
  if (paragraphs.length && said.some(p => p.at >= KEPT_SECONDS)) paragraphs.push('Only the first 4 hours were kept.')
  return paragraphs.join('\n\n')
}

/** Each paragraph's time, and where it starts in the text. */
export function paragraphsOf(text: string): { seconds: number; at: number }[] {
  return [...text.matchAll(TIME)].map(m => ({
    seconds: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]),
    at: m.index,
  }))
}

/** The time of the paragraph holding `offset`, or null for text with no times. */
export function timeAt(text: string, offset: number): number | null {
  const before = paragraphsOf(text).filter(p => p.at <= offset)
  return before[before.length - 1]?.seconds ?? null
}
