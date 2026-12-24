// Clearing old saves a pile at a time: one topic is dealt, the person keeps
// some and lets the rest go to the trash, and may take all of it back.
import type { Pile } from '@kothai/api'
import type { Body } from '@kothai/api/requests'
import { cardsFor } from '../core/db/board.ts'
import { oldItems } from '../core/db/declutter.ts'
import type { ItemCard } from '../core/db/items.ts'
import { transaction } from '../core/db/open.ts'
import { amongTrash, setKept, trashItem } from '../core/db/trash.ts'
import { restoreItem } from './trash.ts'

const PILE = 20
// A topic with fewer old saves than this shares the pool with others like it.
const OWN_PILE = 8
// 'General' is what an item is called until a model has named its topic.
const NO_TOPIC = ['', 'General']

// By topic, null for the pool, each oldest first.
function byTopic(userId: string, now: number): [string | null, string[]][] {
  const old = oldItems(userId, now)
  const counts = new Map<string, number>()
  for (const { category } of old) counts.set(category, (counts.get(category) ?? 0) + 1)
  const topics = new Map<string | null, string[]>()
  for (const { id, category } of old) {
    const own = !NO_TOPIC.includes(category) && (counts.get(category) ?? 0) >= OWN_PILE
    const topic = own ? category : null
    const ids = topics.get(topic)
    if (ids) ids.push(id)
    else topics.set(topic, [id])
  }
  return [...topics]
}

// Null when nothing old is left. `after` is the topic just shown, null for the
// pool: it comes up again only when it is the last one.
export function nextPile(
  userId: string,
  {
    after,
    now = Date.now(),
    random = Math.random,
  }: { after?: string | null; now?: number; random?: () => number } = {},
): (Omit<Pile, 'items'> & { items: ItemCard[] }) | null {
  const all = byTopic(userId, now)
  const others = all.filter(([topic]) => topic !== after)
  const topics = (others.length ? others : all).sort(
    ([a, x], [b, y]) => y.length - x.length || (a ?? '').localeCompare(b ?? ''),
  )
  // The topics end to end, each as long as it has saves: the draw falls in one,
  // so a big topic comes up more often.
  let at = random() * topics.reduce((sum, [, ids]) => sum + ids.length, 0)
  const drawn = topics.find(([, ids]) => {
    at -= ids.length
    return at < 0
  })
  if (!drawn) return null
  const [topic, ids] = drawn
  return { topic, total: ids.length, items: cardsFor(userId, ids.slice(0, PILE)) }
}

// Answers how things now stand, for undo to take back: what is kept, and which
// of `letGo` are in the trash, whether this call put them there or an earlier
// one. When a first answer was lost and the person pressed again, the second
// said nothing was let go, and there was nothing to undo the pile with. For the
// same reason one kept only the second time comes back from the trash.
//
// Left out is a save that is gone, or that has gained a note, a highlight or a
// space since the pile was dealt.
export function decide(
  userId: string,
  { keep, letGo }: Body<'declutter'>,
  now = Date.now(),
): { kept: string[]; letGo: string[] } {
  return transaction(() => {
    const at = new Date(now).toISOString()
    const kept = [...new Set(keep)].filter(id => setKept(userId, id, at) || restoreItem(userId, id))
    // Asked after the keeps are written, so an id in both lists is kept.
    for (const { id } of oldItems(userId, now, { dealt: letGo })) trashItem(userId, id)
    return { kept, letGo: amongTrash(userId, letGo) }
  })
}

// Leaves things as they were, so nothing here counts as kept and all of it is
// offered again. One that has left the trash since is passed over.
export function undo(userId: string, { keep, letGo }: Body<'declutter'>): void {
  transaction(() => {
    for (const id of keep) setKept(userId, id, null)
    for (const id of letGo) restoreItem(userId, id, { kept: false })
  })
}
