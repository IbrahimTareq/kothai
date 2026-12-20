// Re-runs the model pass an endpoint outage cost, once the endpoint is back:
// each note's own pass, and a library re-embed the outage stopped.
// Imported for its side effect by apps/server/index.ts; it exports nothing.
//
// A note enriched while the endpoint was down (out of credits, timing out)
// keeps its heuristic title and no embedding. Its classify and embed markers
// stay unset, but enrichNote clears `pending` regardless, so the boot sweep
// never looks at it again — before this, only the Settings backlog button
// retried it, and only if someone noticed the count.
//
// Narrower than that button (enrich.queueBacklog) on two counts. A pending note
// is skipped: its own pass is still ahead of it, queued or waiting on its
// Instagram fetch. A note owed only a thumbnail description is skipped too —
// the hours-long vision stall stepsFor's comment refuses to start unasked.
//
// Registered on the remote singleton directly rather than through the facade:
// only an endpoint has a circuit to recover (see circuit.ts), and a facade
// export for one caller would cost the export budget a statement.
import * as store from '../data/notes.ts'
import * as ai from './index.ts'
import { stepsFor } from './backlog.ts'
import { queueEnrich } from './enrich.ts'
import { queueOwedReembed } from './reembed.ts'
import { withTrigger } from './usage.ts'
import { remoteProvider } from './providers/remote-singleton.ts'

// Ids queued here whose job has not finished. A circuit that flaps recovers
// more than once, and each recovery would otherwise queue the whole set again
// behind the copies still waiting their turn.
const queued = new Set<string>()

remoteProvider.onRecover(() => {
  const todo = store
    .allNotes()
    .filter(n => !n.pending && !queued.has(n.id) && stepsFor(n, ai.roleEnabled).some(s => s !== 'thumbVision'))
  for (const n of todo) {
    queued.add(n.id)
    withTrigger('recovery', () => queueEnrich(n.id, n.content)).finally(() => queued.delete(n.id))
  }
  if (todo.length) console.log(`[enrich] inference endpoint recovered — re-queued ${todo.length} notes`)
  // A re-embed sweep the outage stopped: its markers stayed stale, and only a
  // reboot or a reconnect retried it, so an upgrading library sat on its
  // on-device vectors after the endpoint was back. Queued at most once.
  if (queueOwedReembed()) console.log('[enrich] inference endpoint recovered — resuming the library re-embed')
})
