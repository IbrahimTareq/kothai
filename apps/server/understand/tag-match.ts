// Snaps a new tag to one already in the library that means the same, so the
// library converges on one form ("cooking" becomes the "recipes" it has).
// Forward only: tags already on items are never rewritten, and what a person
// types is left as they typed it.
import * as ai from '../ai/index.ts'
import { withStep } from '../ai/usage.ts'
import { saveTagVector, tagVectors } from '../core/db/tags.ts'
import { cosine } from '../data/embedding.ts'

const THRESHOLD = 0.88

type Vector = Float32Array | number[]
// Swapped in tests. Labelled apart, so the usage panel can show what matching
// tags costs beside indexing.
type Embed = (text: string) => Promise<number[]>
const tagEmbed: Embed = text => withStep('tag-embed', () => ai.embedText(text))

export function nearestTag(vec: Vector, entries: Iterable<[string, Vector]>, threshold = THRESHOLD): string | null {
  let best: string | null = null
  let top = threshold
  for (const [tag, v] of entries) {
    const score = cosine(vec, v)
    if (score >= top) [best, top] = [tag, score]
  }
  return best
}

// `model` names the vectors to compare with (embed-key.ts): those of another
// model sit in another space, and comparing across is noise.
export async function matchTags(userId: string, model: string, tags: string[], embed = tagEmbed): Promise<string[]> {
  const known = new Map<string, Vector>(tagVectors(userId, model))
  let vectors: Map<string, number[]>
  try {
    // Every new tag at once: one after another, a fresh library paid a round
    // trip per tag for every item it labelled.
    const fresh = [...new Set(tags.filter(t => !known.has(t)))]
    vectors = new Map(await Promise.all(fresh.map(async t => [t, await embed(t)] as const)))
  } catch {
    return tags // never lose a tag to a failed match
  }
  const out = new Set<string>()
  for (const tag of tags) {
    const vec = vectors.get(tag)
    if (!vec || known.has(tag)) {
      out.add(tag)
      continue
    }
    const match = nearestTag(vec, known)
    out.add(match ?? tag)
    // A tag added here is a match for the ones after it, so near-synonyms
    // within one item collapse too.
    if (!match) {
      known.set(tag, vec)
      saveTagVector(userId, model, tag, vec)
    }
  }
  return [...out]
}

// Makes tags that are already on an item something new ones can match. One at a
// time, unlike above: this runs for the whole library at once when a model is
// connected, and each item's tags together would swamp the provider.
export async function learnTags(userId: string, model: string, tags: string[], embed = tagEmbed): Promise<void> {
  const known = new Set(tagVectors(userId, model).map(([tag]) => tag))
  for (const tag of new Set(tags)) if (!known.has(tag)) saveTagVector(userId, model, tag, await embed(tag))
}
