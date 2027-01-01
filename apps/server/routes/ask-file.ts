// Ask told to do something with saves: which ones, putting them where they were
// told to go, and saying what was done. The words are this file's and not the
// model's, which would say it was done whether or not it was.
import type { Did, Shown } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import type { FileGroup } from '../ai/plan.ts'
import type { ChatMessage, FiledItems } from '../core/db/chats.ts'
import { getItem } from '../core/db/items.ts'
import { passagesOf } from '../core/db/passages.ts'
import type { Passage } from '../core/db/passages.ts'
import { fileSaves, sameName, spaceNamed, undoFiling } from '../core/file-saves.ts'
import type { Filing } from '../core/file-saves.ts'
import type { Found } from '../find/ask.ts'
import { gather } from '../find/gather.ts'
import { fail, json } from '../lib/http.ts'
import type { Who } from '../accounts/index.ts'

export interface Carried {
  text: string
  sources: Found[]
  show?: Shown & { items?: FiledItems }
}

// As many as are drawn under an answer. The space has the rest.
const DRAWN = 24
// Measured on a real library. "Exactly this, not what only touches on it" left
// 21 of the 55 saves tagged makkah out of their space; "all that is about it,
// however alike" put a lamp and a joke sign in one for coffee.
const BELONGS =
  'Which of these would the person file under this? What is about it, shows it, or is made for it belongs. What only mentions it in passing, or is about something else, does not: often most of them do not. This: '

// The saves the last answer was: those it showed, or those its words cite.
function lastOnes(last: ChatMessage | undefined, only: number[]): string[] {
  if (!last) return []
  if (last.show) {
    const ids = last.sources.map(s => s.id)
    return only.length ? only.flatMap(n => ids[n - 1] ?? []) : ids
  }
  const cited = new Set((last.text.match(/\[[\d,;\s–-]+\]/g) ?? []).flatMap(m => m.match(/\d+/g) ?? []).map(Number))
  return last.sources.filter(s => s.passages?.some(p => cited.has(p.n))).map(s => s.id)
}

// Drawn as cards, and each with a passage: what a follow-up finds it again by.
const drawn = (userId: string, ids: string[]): Found[] =>
  ids.slice(0, DRAWN).flatMap((id, i) => {
    const item = getItem(userId, id)
    if (!item) return []
    const [first] = passagesOf(userId, id)
    const passages = first ? [{ ...first, kind: first.kind as Passage['kind'], pos: 0, n: i + 1 }] : []
    return [{ item, score: 0, passages }]
  })

const saves = (n: number) => `${n} ${n === 1 ? 'save' : 'saves'}`
const listed = (parts: string[]) =>
  parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]

function say({ spaces, tags }: Did): string {
  const lines = spaces.map(
    s => `${s.made ? 'Made the space' : 'Added to'} **${s.name}**${s.made ? ' with' : ':'} ${saves(s.count)}.`,
  )
  if (tags.length) lines.push(`Tagged ${listed(tags.map(t => `${saves(t.count)} **${t.tag}**`))}.`)
  return lines.join(lines.length > 2 ? '\n\n' : ' ')
}

// `gone`: whether whoever asked has stopped it since. Asked last, with nothing
// waited for between that and the filing: they would not be told of it.
export async function carryOut(
  userId: string,
  groups: FileGroup[],
  last: ChatMessage | undefined,
  gone: () => boolean,
): Promise<Carried> {
  const filings: (Filing & { more: boolean })[] = []
  // One group at a time: each is up to four calls at once, and a small account
  // refused what six groups sent together.
  for (const { shown, only, about, searches, space, tags } of groups) {
    if (shown) {
      filings.push({ itemIds: lastOnes(last, only), space, tags, more: false })
      continue
    }
    const got = await gather(userId, BELONGS + about, searches)
    // Half of what was asked for would read as all of it.
    if (!got)
      return {
        text: 'I could not work out which saves belong, so nothing was changed. Try again in a moment.',
        sources: [],
      }
    // What was taken out of the space by hand stays out: they did not name it.
    const out = new Set(space ? spaceNamed(userId, space)?.removedIds : [])
    const itemIds = got.hits.map(h => h.itemId).filter(id => !out.has(id))
    filings.push({ itemIds, space, tags, more: got.more })
  }
  const ids = [...new Set(filings.flatMap(f => f.itemIds))]
  if (!ids.length) return { text: 'I found no saves that fit, so nothing was changed.', sources: [] }
  if (gone()) return { text: '', sources: [] }
  const filed = fileSaves(userId, filings)
  const sources = drawn(userId, ids)
  if (!filed) return { text: 'Those are all there already.', sources, show: { all: null } }
  // Two spaces asked for and one spoken of read as the other forgotten.
  const same = filings.flatMap(f => (f.space && !filed.did.spaces.some(s => sameName(s.name, f.space)) ? f.space : []))
  const rest = same.length ? ` Nothing new for ${listed(same.map(n => `**${n}**`))}.` : ''
  const more = filings.some(f => f.more) ? ' There may be more that fit, further down than I looked.' : ''
  return { text: say(filed.did) + rest + more, sources, show: { all: null, did: filed.did, items: filed.items } }
}

export function handleUndoFiled(who: Who, res: ServerResponse, id: string) {
  return undoFiling(who.userId, id, who.accountId)
    ? json(res, 200, { ok: true })
    : fail(res, 404, 'not_found', 'nothing to undo')
}
