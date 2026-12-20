import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as chats from '../core/db/chats.ts'
import { ownerId } from '../core/db/open.ts'
import { toChat } from '../note-shape.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'

const MAX_PAGE = 200

export function handleChats(res: ServerResponse, query: URLSearchParams): void {
  const num = (v: string | null, fallback: number) => (/^\d+$/.test(v ?? '') ? Number(v) : fallback)
  const offset = num(query?.get('offset'), 0)
  const limit = Math.min(num(query?.get('limit'), 0) || MAX_PAGE, MAX_PAGE)
  json(res, 200, chats.list(ownerId(), { offset, limit }))
}
export function handleChat(res: ServerResponse, id: string) {
  const chat = chats.get(ownerId(), id)
  return chat ? json(res, 200, { chat: toChat(chat) }) : fail(res, 404, 'not_found', 'chat not found')
}

export async function handleRenameChat(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const { title } = await readBodyAs(req, bodies.renameChat)
  const chat = chats.rename(ownerId(), id, title)
  return chat
    ? json(res, 200, { chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt } })
    : fail(res, 400, 'invalid_input', 'chat not found, or the title was empty')
}
export function handleDeleteChat(res: ServerResponse, id: string) {
  const ok = chats.remove(ownerId(), id)
  return ok ? json(res, 200, { ok }) : fail(res, 404, 'not_found', 'chat not found')
}
