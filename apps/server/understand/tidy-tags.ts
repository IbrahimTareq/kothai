// One tag spelled two ways becomes one: a real library had "3d-printing" on 36
// saves and "3dprinting" on 25. By spelling alone, never by meaning, and never
// on a save whose tags a person chose.
import { listItems, setTags } from '../core/db/items.ts'
import { queue, PRIORITY } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { once, tagCounts } from '../core/db/tags.ts'
import { normalizeTag, twinKey } from '../data/tags.ts'
import { writeWords } from './words.ts'

// The tags as the library spells them, the most used first.
export function inLibrarySpelling(counts: Map<string, number>, tags: string[]): string[] {
  const spelled = new Map<string, string>()
  const uses = (tag: string) => counts.get(tag) ?? 0
  for (const tag of counts.keys()) {
    const key = twinKey(tag)
    const best = spelled.get(key)
    // Used as often, the one with its words apart reads better.
    if (best === undefined || uses(tag) > uses(best) || (uses(tag) === uses(best) && tag.length > best.length))
      spelled.set(key, tag)
  }
  const out = new Set(tags.map(t => spelled.get(twinKey(t)) ?? normalizeTag(t)))
  return [...out].sort((a, b) => uses(b) - uses(a))
}

// Once for a library: after this its labels keep it so.
export function tidyTags(userId: string): void {
  transaction(() => {
    if (!once('tags_tidied')) return
    const counts = tagCounts(userId)
    for (const { id, tags, tagsEdited } of listItems(userId)) {
      if (tagsEdited) continue
      const now = inLibrarySpelling(counts, tags)
      if (now.join('\n') === tags.join('\n')) continue
      setTags(userId, id, now, { edited: false })
      if (now.every(t => tags.includes(t)) && now.length === tags.length) continue // put in order, no more
      writeWords(userId, id)
      queue(userId, id, 'index', { priority: PRIORITY.bulk, reason: 'boot' })
    }
  })
}
