// Tags across the library: how often each is used, and the vector that lets a
// new one be matched to an old one that means the same.
import { decodeEmbedding, encodeEmbedding } from '../../data/embedding.ts'
import { normalizeTag } from '../../data/tags.ts'
import { db } from './open.ts'

// The most used, for the model to reuse. Counted as normalised, so "ML" and
// "ml" are one tag; by count, then by name, so the list does not shuffle. An
// item in the trash keeps its tags, and they do not count.
export function topTags(userId: string, limit = 60): string[] {
  const counts = new Map<string, number>()
  const used = db()
    .prepare(
      `SELECT tag, count(*) AS n FROM item_tags t JOIN items i ON i.id = t.item_id
         WHERE t.user_id = ? AND i.deleted_at IS NULL GROUP BY tag`,
    )
    .all(userId)
  for (const r of used) {
    const tag = normalizeTag(r.tag)
    if (tag) counts.set(tag, (counts.get(tag) ?? 0) + Number(r.n))
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tag]) => tag)
}

export function tagVectors(userId: string, model: string): [string, Float32Array][] {
  const out: [string, Float32Array][] = []
  for (const r of db().prepare('SELECT tag, v FROM tag_vectors WHERE user_id = ? AND model = ?').all(userId, model)) {
    const v = r.v instanceof Uint8Array ? decodeEmbedding(r.v) : null
    if (v) out.push([String(r.tag), v])
  }
  return out
}

// Which of these already have a vector, without reading thousands to find out.
export const tagsWithVector = (userId: string, model: string, tags: string[]): Set<string> =>
  new Set(
    db()
      .prepare(
        'SELECT tag FROM tag_vectors WHERE user_id = ? AND model = ? AND tag IN (SELECT value FROM json_each(?))',
      )
      .all(userId, model, JSON.stringify(tags))
      .map(r => String(r.tag)),
  )

// An empty vector is not kept: the tag would never be embedded again, and
// never matched.
export function saveTagVector(userId: string, model: string, tag: string, vector: number[] | Float32Array): void {
  const v = encodeEmbedding(vector)
  if (v)
    db()
      .prepare('INSERT OR REPLACE INTO tag_vectors (user_id, model, tag, v) VALUES (?, ?, ?, ?)')
      .run(userId, model, tag, v)
}
