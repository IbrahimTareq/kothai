// The old saves a week brings back: which could be, and which have been.
import { db } from './open.ts'

export interface Tagged {
  id: string
  createdAt: string
  tags: string[]
}
export interface Choice {
  id: string
  because: string // the recent save it is like
}
export interface Shown {
  item: Tagged
  because: string | null
  hidden: boolean
}

// As JSON, not joined by a comma: a tag may hold any character.
const TAGGED = `i.id, i.created_at,
  (SELECT json_group_array(tag) FROM (SELECT tag FROM item_tags WHERE item_id = i.id ORDER BY pos)) AS tags`
const tagged = (r: Record<string, unknown>): Tagged => ({
  id: String(r.id),
  createdAt: String(r.created_at),
  tags: JSON.parse(String(r.tags)),
})
const iso = (now: number) => new Date(now).toISOString()

// Labelled only: until a model has read it, a save has no tags of its own.
const LIVE = 'i.user_id = :user AND i.deleted_at IS NULL AND i.labelled_at IS NOT NULL'

export const newestTagged = (userId: string, limit: number): Tagged[] =>
  db()
    .prepare(`SELECT ${TAGGED} FROM items i WHERE ${LIVE} ORDER BY i.created_at DESC, i.seq DESC LIMIT :limit`)
    .all({ user: userId, limit })
    .map(tagged)

// Saved over so many months ago, not opened for as long, and not shown in the
// last year. Oldest first. Unlike Declutter's (declutter.ts), a save with a note,
// a highlight or a space is among them: those are signs that it matters.
// 'floor' for the reason given there.
//
// Only those with at least `alike` of `tags`: on a library of 10,000, reading the
// tags of the rest was most of the work.
export const unopened = (userId: string, now: number, months: number, tags: string[], alike: number): Tagged[] =>
  db()
    .prepare(
      `WITH cut AS (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', :now, :back, 'floor') AS at)
       SELECT ${TAGGED} FROM items i, cut WHERE ${LIVE}
         AND i.created_at < cut.at AND (i.opened_at IS NULL OR i.opened_at < cut.at)
         AND i.id NOT IN (SELECT item_id FROM shown
           WHERE user_id = :user AND shown_at > strftime('%Y-%m-%dT%H:%M:%fZ', :now, '-1 year', 'floor'))
         AND i.id IN (SELECT item_id FROM item_tags WHERE user_id = :user AND tag IN (SELECT value FROM json_each(:tags))
           GROUP BY item_id HAVING count(*) >= :alike)
         ORDER BY i.created_at, i.seq`,
    )
    .all({ user: userId, now: iso(now), back: `-${months} months`, tags: JSON.stringify(tags), alike })
    .map(tagged)

// How many live saves have each of these tags.
export const tagCounts = (userId: string, tags: string[]): Map<string, number> =>
  new Map(
    db()
      .prepare(
        `SELECT t.tag, count(*) AS n FROM item_tags t JOIN items i ON i.id = t.item_id
           WHERE t.user_id = ? AND t.tag IN (SELECT value FROM json_each(?)) AND i.deleted_at IS NULL GROUP BY t.tag`,
      )
      .all(userId, JSON.stringify(tags))
      .map(r => [String(r.tag), Number(r.n)]),
  )

// By position, those in the trash too: their places are taken.
export const shownIn = (userId: string, week: string): Shown[] =>
  db()
    .prepare(
      `SELECT ${TAGGED}, s.because_id, s.hidden FROM shown s JOIN items i ON i.id = s.item_id
         WHERE s.user_id = ? AND s.week = ? ORDER BY s.pos`,
    )
    .all(userId, week)
    .map(r => ({
      item: tagged(r),
      because: r.because_id === null ? null : String(r.because_id),
      hidden: r.hidden === 1,
    }))

// After the last place taken, not at the count of them: a restore leaves out a
// pick that was deleted for good, and the count was then a place still in use.
export function addShown(userId: string, week: string, now: number, picks: Choice[]): void {
  const add = db().prepare(
    `INSERT INTO shown (user_id, week, pos, item_id, because_id, shown_at)
       VALUES (?1, ?2, (SELECT coalesce(max(pos), -1) + 1 FROM shown WHERE user_id = ?1 AND week = ?2), ?3, ?4, ?5)`,
  )
  for (const p of picks) add.run(userId, week, p.id, p.because, iso(now))
}

export const hideShown = (userId: string, week: string): void =>
  void db().prepare('UPDATE shown SET hidden = 1 WHERE user_id = ? AND week = ?').run(userId, week)
