// Declutter: a pile of old saves, the person's decision about it, and undoing
// that decision.
import type { Pile } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { decide, nextPile, undo } from '../bringback/piles.ts'
import { json, readBodyAs } from '../lib/http.ts'
import { toItem } from './wire.ts'

export function handleNextPile(userId: string, res: ServerResponse, params: URLSearchParams) {
  // Empty is the pool, which has no name. Absent is a first pile, after none.
  const after = params.has('after') ? params.get('after') || null : undefined
  const pile = nextPile(userId, { after })
  const body: { pile: Pile | null } = { pile: pile && { ...pile, items: pile.items.map(toItem) } }
  json(res, 200, body)
}

export async function handleDeclutter(userId: string, req: IncomingMessage, res: ServerResponse) {
  json(res, 200, decide(userId, await readBodyAs(req, bodies.declutter)))
}

export async function handleUndoDeclutter(userId: string, req: IncomingMessage, res: ServerResponse) {
  undo(userId, await readBodyAs(req, bodies.declutter))
  json(res, 200, { ok: true })
}
