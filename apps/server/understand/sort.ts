// A save newly labelled goes in the spaces it belongs in: of those Kothai adds
// to, and never a new one. Making spaces is for "Sort my saves"
// (core/sort-library.ts), which the person asks for.
import * as ai from '../ai/index.ts'
import { getItem } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { markSorted } from '../core/db/sorts.ts'
import * as spaces from '../core/db/spaces.ts'
import { complete } from './next-step.ts'

export async function sortJob(job: Job): Promise<void> {
  const { userId, itemId } = job
  const item = getItem(userId, itemId)
  const into = spaces.all(userId).filter(s => s.auto)
  if (!item || !into.length || !ai.roleEnabled('llm')) return void complete(job, () => {})
  const places = await ai.sorting.sortSaves(
    into.map(s => ({ name: s.name, holds: s.description ?? '' })),
    [{ title: item.title, summary: item.summary }],
  )
  // Asked again it may well answer: later, as any failure that passes.
  if (!places) throw Object.assign(new Error('the model did not say where it goes'), { transient: true })
  complete(job, () => {
    for (const at of places[0]) {
      // As it is now: what the person did while the model was asked wins.
      const space = spaces.get(userId, into[at].id)
      if (space?.auto && !space.removedIds.includes(itemId)) spaces.addItems(userId, space.id, [itemId])
    }
    markSorted(userId, [itemId])
  })
}
