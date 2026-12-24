import type { TrashedItem } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import { daysLeft, emptyTrash, restoreItem } from '../bringback/trash.ts'
import { listTrash } from '../core/db/trash.ts'
import { json } from '../lib/http.ts'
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

export async function handleEmptyTrash(userId: string, res: ServerResponse) {
  json(res, 200, { deleted: await emptyTrash(userId) })
}
