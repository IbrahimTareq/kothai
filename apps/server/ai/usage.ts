// What each model call cost: one ai_usage row per call attempt, labelled with
// the step that made it (classify, vision, …) and the trigger that set it off
// (a save, an import, a re-tag …), for Settings' usage panel.
//
// The labels ride an AsyncLocalStorage rather than a parameter. A call sits
// several frames below the code that knows why it is happening: a route
// queues a job, the job calls the facade, the facade a provider, the provider
// the wire. Threading a label through each signature would touch two
// providers that sit at their shape caps, for no behaviour of their own.
import { AsyncLocalStorage } from 'node:async_hooks'
import { ownerId } from '../core/db/open.ts'
import * as store from '../core/db/usage.ts'
import type { UsageRow } from '../core/db/usage.ts'

export type Step =
  | 'classify'
  | 'vision'
  | 'embed'
  | 'tag-embed'
  | 'answer'
  | 'points'
  | 'extract'
  | 'rerank'
  | 'plan'
  | 'sort'
  | 'transcribe'
export type Trigger =
  | 'save'
  | 'restore'
  | 'import'
  | 'sort' // "Sort my saves"
  | 'retag'
  | 'retag-all'
  | 'backlog'
  | 'opened' // a save from before, on its first opening since
  | 'recovery'
  | 'boot'
  | 'reembed'
  | 'tag-edit'
  | 'ask'
  | 'search'
  | 'transcribe' // asked for with the item's button
export type UsageCall = Omit<UsageRow, 'at' | 'step' | 'trigger'>

const labels = new AsyncLocalStorage<{ step?: Step; trigger?: Trigger }>()

export function withTrigger<T>(trigger: Trigger, fn: () => T): T {
  return labels.run({ ...labels.getStore(), trigger }, fn)
}

// The outer step wins. tag-match.ts labels its embeds 'tag-embed' before they
// reach the facade, which would otherwise relabel every one of them 'embed'
// and hide what tag matching costs.
export function withStep<T>(step: Step, fn: () => T): T {
  const outer = labels.getStore()
  return outer?.step ? fn() : labels.run({ ...outer, step }, fn)
}

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000

// Off until the server boots. Tests and scripts run against the real data/
// directory unless told otherwise, and with recording always on, every
// provider test would write rows into the developer's own library database.
let recording = false
let warned = false

export function startUsageLog(now = Date.now()): void {
  store.pruneUsage(now - RETENTION_MS)
  recording = true
}

export function recordUsage(call: UsageCall): void {
  if (!recording) return
  const l = labels.getStore()
  try {
    // The only user: an AI call runs inside a job or a request, and neither
    // label carries who it is yet.
    store.insertUsage(ownerId(), { at: Date.now(), step: l?.step ?? 'other', trigger: l?.trigger ?? 'other', ...call })
  } catch (e) {
    // The one error swallowed on purpose. Usage is observability, and a lost
    // row must never cost the user a label or an answer. Logged once: a
    // database that refuses one write refuses all of them, and every model call
    // would otherwise repeat the line.
    if (warned) return
    warned = true
    console.error('[usage] could not record a model call:', e instanceof Error ? e.message : e)
  }
}
