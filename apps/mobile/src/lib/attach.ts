// What the add sheet is given besides words, and what becomes of it all. Pure: the
// phone's own parts are handed in.
import type { Outcome } from '../../modules/kothai-share'
import { hostOf } from './source.ts'

export interface Attached {
  uri: string
  name: string
  mime: string
  size?: number
}
type Kind = 'photo' | 'PDF' | 'recording'
export const kindOf = ({ mime }: Attached): Kind | null =>
  mime.startsWith('image/')
    ? 'photo'
    : mime === 'application/pdf'
      ? 'PDF'
      : mime.startsWith('audio/')
        ? 'recording'
        : null

// The server's own (apps/server/lib/upload.ts), said before a long upload and not after.
const MOST: Record<Kind, number> = { photo: 25, PDF: 200, recording: 200 }
export function whyNotAttach(file: Attached): string | null {
  const kind = kindOf(file)
  if (!kind) return `Kothai can't keep “${file.name}”. It takes photos, PDFs and recordings`
  if ((file.size ?? 0) > MOST[kind] * 1024 * 1024)
    return `“${file.name}” is too big. A ${kind} can be up to ${MOST[kind]} MB`
  return null
}

// As the cores decide it (Share.swift, Share.kt): one address and nothing else.
const isLink = (text: string) => /^https?:\/\/[^\s/]+\S*$/i.test(text.trim())

/** What saving would do, before it is done: "Saves a note and 2 photos, each its own card". */
export function willSave(text: string, files: Attached[]): string {
  const many = (kind: Kind) => {
    const n = files.filter(f => kindOf(f) === kind).length
    return n ? [n === 1 ? `a ${kind}` : `${n} ${kind}s`] : []
  }
  const words = text.trim() ? [isLink(text) ? `a link to ${hostOf(text.trim())}` : 'a note'] : []
  const all = [...words, ...many('photo'), ...many('PDF'), ...many('recording')]
  if (!all.length) return ''
  const said = all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]
  return `Saves ${said}${words.length + files.length > 1 ? ', each its own card' : ''}`
}

/** One at a time, and what was refused is left with the reason. A picked copy is
 * dropped once it has been handed over, not all of them at the end: one still
 * waiting its turn exists nowhere else in the app. */
export async function saveAll(
  text: string,
  files: Attached[],
  phone: {
    save: (text: string) => Promise<Outcome>
    saveFile: (f: Attached) => Promise<Outcome>
    drop: (f: Attached) => void
  },
  onLeft: (text: string, files: Attached[], problem: string) => void,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = []
  let problem = ''
  let words = text
  let left = files
  if (text.trim()) {
    const o = await phone.save(text)
    if (o.kind === 'refused') problem = o.message
    else {
      outcomes.push(o)
      words = ''
    }
    onLeft(words, left, problem)
  }
  for (const file of files) {
    const o = await phone.saveFile(file)
    if (o.kind === 'refused') problem ||= `${file.name}: ${o.message}`
    else {
      outcomes.push(o)
      left = left.filter(f => f !== file)
      phone.drop(file)
    }
    onLeft(words, left, problem)
  }
  return outcomes
}

// The words the share sheets use (ShareViewController.swift, ShareActivity.kt).
export function said(outcomes: Outcome[]): string {
  if (outcomes.some(o => o.kind === 'signedOut')) return 'Sign in again in the Kothai app'
  if (outcomes.some(o => o.kind === 'unreachable'))
    return 'Saved on this phone, will send when Kothai can reach your server'
  if (outcomes.every(o => o.kind === 'alreadySaved')) return 'Already saved'
  return outcomes.length > 1 ? `Saved ${outcomes.length}` : 'Saved'
}
