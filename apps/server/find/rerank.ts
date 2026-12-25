// A second pass for Ask and MCP: the language model reads the best passages of
// what search found and says which answer the question, best first. Search
// ranks by words and meaning alone, so answers sat at ranks 6–8 and five of ten
// questions the library cannot answer still returned saves (eval, task 17 of
// the phase 3 search plan). Too slow for the board, which never comes here.
import * as ai from '../ai/index.ts'
import { clip, passageBody } from '../ai/prompts.ts'
import { getItem } from '../core/db/items.ts'
import type { Hit, HitPassage } from './search.ts'

// How many items search hands over. Shown two passages each at 280
// characters, that is about 4.5k tokens a question.
export const CANDIDATES = 30
// How many Ask keeps, as many as search gave it before (find/search.ts's
// TOP_K). Here, so that the eval keeps what the route keeps.
export const ASK_ITEMS = 10
// Only this many of an item's passages go to the model, so its third reaches
// Ask and MCP only when the re-rank falls back on search's order.
const SHOWN = 2
const CHARS = 280

type Turn = { role: string; text: string }
const ASKED = 500 // characters of each question before it
// What a follow-up's candidates are judged by. Every
// question the prompt shows, not the one before alone: "Which videos?" then
// "Send it again" names nothing, and every save the chat was about was let go.
function followUp(question: string, history: Turn[]): string {
  const asked = history.filter(m => m.role === 'user' && m.text.trim()).map(m => clip(m.text, ASKED))
  if (!asked.length) return question
  return `${question}
(It follows these, oldest first: ${asked.map(q => JSON.stringify(q)).join(', ')}. If it goes back to what they were about, passages that help with them help. If it is about something new, only its own do.)`
}

// `history`: the chat a follow-up is in.
export async function rerank(
  userId: string,
  question: string,
  hits: Hit[],
  keep: number,
  history: Turn[] = [],
): Promise<Hit[]> {
  if (!hits.length) return []
  if (!ai.roleEnabled('llm')) return hits.slice(0, keep)
  const shown = hits.flatMap(hit => {
    const item = getItem(userId, hit.itemId)
    if (!item) return []
    const title = item.title || item.siteTitle || ''
    return hit.passages.slice(0, SHOWN).map(p => ({ hit, p, title, text: clip(passageBody(p, item), CHARS) }))
  })
  // A failure falls back on search's order and never empties the answer: words
  // and meaning still found something. Only the model's "none" does.
  let picked: number[] | null
  try {
    picked = await ai.rerank(
      followUp(question, history),
      shown.map(({ title, text }, i) => ({ n: i + 1, title, text })),
    )
  } catch (e) {
    console.error('[find] re-rank failed:', e)
    return hits.slice(0, keep)
  }
  if (!picked) {
    console.error('[find] re-rank failed:', 'the answer was not passage numbers')
    return hits.slice(0, keep)
  }
  // Items in the order of their first chosen passage; each keeps only the ones
  // chosen, in the model's order, so the first is the one a link opens.
  const chosen = new Map<Hit, HitPassage[]>()
  for (const n of picked) {
    const { hit, p } = shown[n - 1]
    if (!chosen.has(hit) && chosen.size === keep) continue
    chosen.set(hit, [...(chosen.get(hit) ?? []), p])
  }
  return [...chosen].map(([hit, passages]) => ({ ...hit, passages }))
}
