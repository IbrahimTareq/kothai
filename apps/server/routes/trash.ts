import type { TrashedItem } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import { daysLeft, emptyTrash, restoreItem } from '../bringback/trash.ts'
import { listTrash } from '../core/db/trash.ts'
import { fail, json } from '../lib/http.ts'
import { answer } from './items.ts'
import { toItem } from './wire.ts'

export function handleTrash(userId: string, res: ServerResponse) {
  const body: { items: TrashedItem[] } = {
    items: listTrash(userId).map(i => ({ ...toItem(i), deletedAt: i.deletedAt, daysLeft: daysLeft(i.deletedAt) })),
  }
  json(res, 200, body)
}

export const handleRestoreItem = (userId: string, res: ServerResponse, id: string) =>
  answer(res, restoreItem(userId, id))

// Only as the list writes it: these are compared as text, and "zzz" or "2099"
// comes after every date there is.
const isDeletedAt = (s: string) => {
  const at = new Date(s)
  return !Number.isNaN(at.getTime()) && at.toISOString() === s
}

export async function handleEmptyTrash(userId: string, res: ServerResponse, params: URLSearchParams) {
  const through = params.get('through')
  if (!through || !isDeletedAt(through))
    return fail(res, 400, 'invalid_input', 'through: the newest deletedAt of the trash you were shown')
  json(res, 200, { deleted: await emptyTrash(userId, through) })
}
