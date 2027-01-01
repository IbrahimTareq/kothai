// A fresh in-memory library and items to put in it, for tests of what sits on
// top of the stores. Real stores throughout: the stand-ins these replaced had
// to copy the stores' behaviour by hand, and once hid a bug by copying it wrong.
import path from 'node:path'
import { setSlides, setThumb } from '../../apps/server/core/db/files.ts'
import { addItem, getItem, setContent } from '../../apps/server/core/db/items.ts'
import type { Item, NewItem } from '../../apps/server/core/db/items.ts'
import { addInvite, join } from '../../apps/server/core/db/members.ts'
import { queue } from '../../apps/server/core/db/jobs.ts'
import { _useMemoryDb, db, ownerId } from '../../apps/server/core/db/open.ts'
import { writeWords } from '../../apps/server/understand/words.ts'

export let u = ''
export function fresh(): void {
  _useMemoryDb()
  u = ownerId()
}

// Someone who shares the library, as if they had accepted an invitation.
export function addMember(email: string): string {
  const now = new Date().toISOString()
  addInvite(u, { tokenHash: email, now, expiresAt: '2999-01-01T00:00:00.000Z' })
  const joined = join(email, { email, passwordHash: '', now })
  if (typeof joined === 'string') throw new Error(joined)
  return joined.userId
}

export interface Saved extends Partial<NewItem> {
  content?: string // typed text, or an article when there is a link
  thumb?: string
  slides?: string[]
  pending?: boolean
}

let n = 0
export function save({ content, thumb, slides, pending, ...item }: Saved = {}): Item {
  const url = item.url === undefined && content === undefined ? `https://example.com/${++n}` : (item.url ?? null)
  const { id } = addItem(u, { type: 'link', title: '', ...item, url })
  if (content) setContent(u, id, url ? 'page' : 'typed', content)
  if (thumb) setThumb(u, id, { name: path.basename(thumb), ratio: null })
  if (slides)
    setSlides(
      u,
      id,
      slides.map(s => path.basename(s)),
    )
  if (pending) queue(u, id, 'fetch', { priority: 30, reason: 'save' })
  writeWords(u, id)
  const saved = getItem(u, id)
  if (!saved) throw new Error('the item just saved is gone')
  return saved
}

// The items whose passages the word index matches.
export const indexed = (match: string): string[] =>
  db()
    .prepare(
      `SELECT DISTINCT p.item_id FROM passage_words w JOIN passages p ON p.id = w.rowid
         WHERE passage_words MATCH ? ORDER BY p.item_id`,
    )
    .all(match)
    .map(r => String(r.item_id))

export const jobs = (): { item: string; kind: string; reason: string; priority: number }[] =>
  db()
    .prepare('SELECT item_id AS item, kind, reason, priority FROM jobs ORDER BY id')
    .all()
    .map(r => ({
      item: String(r.item),
      kind: String(r.kind),
      reason: String(r.reason),
      priority: Number(r.priority),
    }))
