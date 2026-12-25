// The week's three old saves, and hiding them until the next.
import type { BringBack } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { thisWeek } from '../bringback/weekly.ts'
import { hideShown } from '../core/db/shown.ts'
import { json, readBodyAs } from '../lib/http.ts'
import { toItem } from './wire.ts'

export function handleBringBack(userId: string, res: ServerResponse): void {
  const { week, picks } = thisWeek(userId)
  const body: BringBack = { week, picks: picks.map(({ item, because }) => ({ item: toItem(item), because })) }
  json(res, 200, body)
}

// The week is said, not assumed: Hide pressed on a page left open over Monday
// took away the new week's row, which nobody had seen.
export async function handleHideBringBack(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { week } = await readBodyAs(req, bodies.hideBringBack)
  hideShown(userId, week)
  json(res, 200, { ok: true })
}
