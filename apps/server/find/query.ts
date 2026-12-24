// Some words as a vector, to find by meaning, with the cut-off to find by.
import * as ai from '../ai/index.ts'
import { searchKey } from '../understand/embed-key.ts'
import { floorFor, measureFloor } from './floor.ts'
import type { QueryMeaning } from './search.ts'

// The same words are asked again and again: the board as a search is typed and
// retyped, Ask's follow-ups, an assistant over MCP. Each is a paid call.
const CACHED = 200
const vectors = new Map<string, number[]>()

// Null when there is nothing to compare the words with, no floor to compare
// them by yet, or no answer: the embedding model is often another service than
// the one that writes, and words alone still find most things.
export async function queryMeaning(userId: string, text: string): Promise<QueryMeaning | null> {
  const model = searchKey(userId)
  if (!model) return null
  const floor = floorFor(userId, model)
  if (floor === null) {
    // The index job measures after each save, but one that failed there (the
    // controls rate-limited right after a whole library was re-embedded) would
    // leave meaning off until the next save. So a question tries again, without
    // waiting: this one finds by words, the next by meaning too.
    measureFloor(userId, model).catch(e => console.error('[floor] not measured:', e instanceof Error ? e.message : e))
    return null
  }
  const id = `${model}\n${text}`
  let vector = vectors.get(id)
  if (!vector) {
    try {
      // Embedded as a query, not as a document: see ai/embed-input.ts's embedInput.
      vector = await ai.embedText(text, { mode: 'query' })
    } catch (e) {
      console.error('[find] finding by words only:', e instanceof Error ? e.message : e)
      return null
    }
    vectors.set(id, vector)
    // The oldest first: a Map keeps the order its keys were set in.
    const [oldest] = vectors.keys()
    if (vectors.size > CACHED) vectors.delete(oldest)
  }
  return { model, vector, floor }
}
