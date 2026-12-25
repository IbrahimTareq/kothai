// What is sent of a text too long to send whole. An article says what it is in
// its opening, so a cut there loses little. An hour of speech does not: read
// from its first ten minutes, a talk was summed up by its introduction.
import net from 'node:net'
import { endpointAt } from '../ai/endpoints.ts'
import { getAiConfig } from '../config.ts'
import { isBlockedAddress } from '../lib/ssrf.ts'

const GAP = '\n\n…\n\n'

// At most `max` characters: all of it, or its start, middle and end in equal
// parts, each opening where a paragraph does.
export function windowsOf(text: string, max: number): string {
  if (text.length <= max) return text
  const size = Math.floor((max - 2 * GAP.length) / 3)
  // The first paragraph starting in [from, from + size), so that a part is not
  // left empty by a paragraph longer than it; failing that, the next word.
  const part = (from: number, to = from + size) => {
    const paragraph = from === 0 ? 0 : text.indexOf('\n\n', from - 2) + 2
    const start = paragraph >= Math.max(from, 0) && paragraph < from + size ? paragraph : text.indexOf(' ', from) + 1
    const end = to >= text.length ? text.length : text.lastIndexOf(' ', to)
    return text.slice(start, Math.max(start, end)).trim()
  }
  return [part(0), part(Math.floor((text.length - size) / 2)), part(text.length - size)].join(GAP)
}

// Whether the language model runs on this machine or its network. Such a one is
// sized for a graphics card (Ollama gives 8,192 tokens unless told otherwise,
// and cuts the rest off without a word), so it is never sent an hour of speech.
export function localModel(): boolean {
  const { baseUrl } = getAiConfig().roles.llm
  if (!baseUrl) return false
  const known = endpointAt(baseUrl)
  if (known) return !known.needsKey
  const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '')
  return net.isIP(host) ? isBlockedAddress(host) : !host.includes('.') || /\.(local|internal|lan)$/.test(host)
}
