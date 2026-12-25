// What a person asks for, as opposed to what a save sets off by itself: label
// this again, label everything again, read what was saved before, index it all.
import { getAiConfig } from '../config.ts'
import { getItem, listItems, patchItem, selectItems } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { itemsWith } from '../core/db/job-progress.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import type { Kind } from '../core/db/jobs.ts'
import { forgetLabels } from '../core/db/library.ts'
import { transaction } from '../core/db/open.ts'
import { lacksVectors } from '../core/db/passages.ts'
import * as settings from '../core/db/settings.ts'
import { averageCall } from '../core/db/usage.ts'
import type { Role } from '../ai/roles.ts'
import type { Trigger } from '../ai/usage.ts'
import { aiLimit } from '../core/jobs.ts'
import { embedKey } from './embed-key.ts'
import { nextSteps, rolesOn } from './next-step.ts'

// Starts an item off at the first step it is owed. False when there is nothing
// a fetch or a model could add.
// Never an extract: Re-tag asks for new labels, not for a model to read the
// save again.
function begin(userId: string, item: Item, on: Record<Role, boolean>, priority: number, reason: Trigger): boolean {
  const [first] = nextSteps(item, on, { extract: false })
  if (first === 'index') return false
  queue(userId, item.id, first, { priority, reason })
  return true
}

// "Re-tag" on one item. Its tags are replaced, a person's own included: that
// is what was asked for, about this one item.
//
// `afresh`: everything of it, as when it was saved: fetched, looked through and
// labelled. That is a pull on its card, which says nothing of tags, so tags a
// person chose are kept.
export function relabel(userId: string, id: string, afresh = false): Item | null {
  return transaction(() => {
    const item = patchItem(userId, id, {
      labelledAt: null,
      ...(afresh ? { extractedAt: null, glancedAt: null, likely: null, fetchTries: 0 } : { tagsEdited: false }),
      // A PDF's read is its fetch, owed only until it has been.
      ...(afresh && getItem(userId, id)?.type === 'pdf' ? { fetchedAt: null } : {}),
    })
    if (item && afresh) {
      const [next] = item.url ? (['fetch'] as const) : nextSteps(item, rolesOn(), { extract: true })
      queue(userId, id, next, { priority: PRIORITY.waitedFor, reason: 'save' })
    } else if (item) begin(userId, item, rolesOn(), PRIORITY.now, 'retag')
    return getItem(userId, id)
  })
}

// "Re-tag everything". Labels what was labelled before too: an item labelled
// from its bare address months ago is not missing a label, it has a bad one.
//
// Tags a person chose are kept, unlike above. Across a whole library one click
// would otherwise destroy every correction they ever made, with no undo.
// Answers how many items that is.
export function relabelAll(userId: string): number {
  return transaction(() => {
    forgetLabels(userId)
    const on = rolesOn()
    return selectItems(userId, 'ORDER BY i.seq DESC').filter(i => begin(userId, i, on, PRIORITY.bulk, 'retag-all'))
      .length
  })
}

// Work a person would see still to do.
const READING: Kind[] = ['fetch', 'read', 'extract', 'label']

// Items already saved that a model has not labelled, and nothing is going to:
// the person is asked first, because labelling them costs money. Labels only:
// what they name has an offer of its own (readOld).
function unread(userId: string): { item: Item; steps: Kind[] }[] {
  const on = rolesOn()
  if (!on.llm && !on.vision) return []
  const busy = itemsWith(READING, { failed: true })
  return selectItems(userId, 'AND i.labelled_at IS NULL ORDER BY i.seq DESC')
    .filter(item => !busy.has(item.id))
    .map(item => ({ item, steps: nextSteps(item, on, { extract: false }).filter(k => k === 'label') }))
    .filter(x => x.steps.length)
}

export interface Estimate {
  costUsd: number | null // null when the model has not run yet, or reports no cost
  minutes: number | null
}

// From what this model's calls have really cost here, which is right for a
// price nobody published as much as for one that changed yesterday.
function estimate(userId: string, n: number, step: 'classify' | 'extract' = 'classify'): Estimate {
  const { envModels } = getAiConfig()
  const models = { ...settings.get(userId), ...envModels }
  if (!n) return { costUsd: 0, minutes: 0 }
  const one = averageCall(userId, step, step === 'extract' && rolesOn().vision ? models.vision : models.llm)
  const costUsd = one?.costUsd != null ? n * one.costUsd : null
  return { costUsd, minutes: one ? Math.ceil((n * one.ms) / aiLimit() / 60_000) : null }
}

// `old`: how many saves were never read for what they name (progress).
export function backlog(userId: string, old = 0): { count: number; estimate: Estimate; oldEstimate: Estimate } {
  const work = unread(userId)
  return {
    count: work.length,
    estimate: estimate(userId, work.length),
    oldEstimate: estimate(userId, old, 'extract'),
  }
}

// The person said yes. `old`: to having the saves from before 011 read for what
// they name, by their words and covers: their videos are 1,500 downloads.
export function readBacklog(userId: string, old = false): { queued: number; estimate: Estimate } {
  return transaction(() => {
    if (old) return readOld(userId)
    const work = unread(userId)
    const answer = { queued: work.length, estimate: estimate(userId, work.length) }
    for (const { item, steps } of work) queue(userId, item.id, steps[0], { priority: PRIORITY.bulk, reason: 'backlog' })
    return answer
  })
}

function readOld(userId: string) {
  const on = rolesOn()
  // As progress counts them. One still being fetched is a new save, and is read next.
  const failed = itemsWith(['extract'], { failed: true })
  const busy = itemsWith(READING)
  const all = selectItems(
    userId,
    'AND i.extracted_at IS NULL AND i.glanced_at IS NULL AND i.likely IS NOT 0 ORDER BY i.seq DESC',
  ).filter(item => !busy.has(item.id) && !failed.has(item.id))
  const work = all.filter(item => nextSteps(item, on, { extract: true }).includes('extract'))
  // Nothing to read, ever: left as they were, the offer counted them for good.
  for (const item of all) if (!work.includes(item)) patchItem(userId, item.id, { glancedAt: new Date().toISOString() })
  for (const { id } of work) queue(userId, id, 'extract', { priority: PRIORITY.bulk, reason: 'backlog' })
  return { queued: work.length, estimate: estimate(userId, work.length, 'extract') }
}

// Search vectors are made at once, unlike labels: the whole of a 2,000-item
// library costs a cent or two.
function indexAll(userId: string): void {
  transaction(() => {
    for (const { id } of listItems(userId)) queue(userId, id, 'index', { priority: PRIORITY.bulk, reason: 'reembed' })
  })
}

// At start, and whenever the embedding model or its address may have changed:
// indexes the library if anything in it has no vector from the model in use.
export function indexIfNeeded(userId: string): void {
  const key = embedKey(userId)
  if (key && lacksVectors(userId, key)) indexAll(userId)
}
