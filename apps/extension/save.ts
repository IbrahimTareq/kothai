// A save, from the click to what the pop-up says about it.
import { ApiRequestError, createClient } from '@kothai/api'
import { connection, mayReach } from './connection.ts'

export interface SaveRequest {
  url: string
  note?: string
  clientId?: string
}
export type Outcome =
  | { ok: true; id: string; alreadySaved: boolean }
  | { ok: false; why: 'unreachable' }
  | { ok: false; why: 'disconnected' }
  | { ok: false; why: 'refused'; message: string }

// The browser ends a worker whose request has had no answer for 30 seconds, and
// the pop-up would then say "Saving…" for good.
const PATIENCE_MS = 20_000

// Run by the worker, not the pop-up: closing that ends its own requests.
export async function save({ url, note, clientId }: SaveRequest): Promise<Outcome> {
  const to = await connection()
  if (!to) return { ok: false, why: 'disconnected' }
  const client = createClient({
    baseUrl: to.origin,
    token: to.token,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(PATIENCE_MS) }),
  })
  try {
    const { id, alreadySaved } = await client.saveItem({ url, note }, clientId)
    return { ok: true, id, alreadySaved }
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e
    if (e.status === 401) return { ok: false, why: 'disconnected' }
    if (e.code !== 'network') return { ok: false, why: 'refused', message: e.message }
    // Site access taken away in the browser's settings reads as no network at all,
    // and trying again would never help.
    return { ok: false, why: (await mayReach(to.origin)) ? 'unreachable' : 'disconnected' }
  }
}

// One opening of the pop-up on one page.
export function visit(url: string, send: (req: SaveRequest) => Promise<Outcome>) {
  const clientId = crypto.randomUUID()
  let tries = 0
  return {
    // The same id each time, so that trying again after a lost answer makes no
    // second card. The server then calls it "already saved", which it is only
    // because of the first try.
    async page(): Promise<Outcome> {
      const again = tries++ > 0
      const got = await send({ url, clientId })
      return got.ok && again ? { ...got, alreadySaved: false } : got
    },
    // Without the id: the server takes a second request with it for a retry of
    // the first, answers 200 and drops the note.
    note: (note: string) => send({ url, note }),
  }
}

export const canSave = (url: string | undefined): url is string => /^https?:\/\//i.test(url ?? '')

export function told(got: Outcome, host: string, what: 'page' | 'note'): string {
  if (got.ok) return what === 'note' ? 'Note added' : got.alreadySaved ? 'Already in Kothai' : 'Saved'
  const lost = what === 'note' ? 'Your note was not added.' : 'Not saved.'
  if (got.why === 'unreachable') return `Can’t reach ${host}. ${lost}`
  if (got.why === 'disconnected') return `This browser is no longer connected to ${host}. ${lost}`
  return `${lost} ${got.message}`
}
