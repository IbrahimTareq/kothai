import type { ChatsPage } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as chats from '../core/db/chats.ts'
import { libraryId } from '../core/db/open.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { decodeCursor, encodeCursor } from './cursor.ts'
import { toChat } from './wire.ts'

const MAX_PAGE = 200

export function handleChats(userId: string, res: ServerResponse, query: URLSearchParams) {
  const raw = query.get('cursor')
  const library = libraryId()
  const at = raw === null ? null : decodeCursor<{ pos: unknown; library: unknown }>(raw)
  // A restore brings other chats, whose places in the list mean something else.
  if (raw !== null && !(typeof at?.pos === 'number' && Number.isInteger(at.pos) && at.library === library))
    return fail(res, 400, 'bad_cursor', 'bad cursor')
  const limit = Math.min(MAX_PAGE, Math.max(1, parseInt(query.get('limit') || '', 10) || MAX_PAGE))
  const { next, ...page } = chats.list(userId, { before: at && Number(at.pos), limit })
  const body: ChatsPage = { ...page, next: next === null ? null : encodeCursor({ pos: next, library }) }
  json(res, 200, body)
}

export function handleChat(userId: string, res: ServerResponse, id: string) {
  const chat = chats.get(userId, id)
  return chat ? json(res, 200, { chat: toChat(chat) }) : fail(res, 404, 'not_found', 'chat not found')
}

export async function handleRenameChat(userId: string, req: IncomingMessage, res: ServerResponse, id: string) {
  const { title } = await readBodyAs(req, bodies.renameChat)
  if (!title.trim()) return fail(res, 400, 'invalid_input', 'the title is empty')
  const chat = chats.rename(userId, id, title)
  return chat
    ? json(res, 200, { chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt } })
    : fail(res, 404, 'not_found', 'chat not found')
}
export function handleDeleteChat(userId: string, res: ServerResponse, id: string) {
  const ok = chats.remove(userId, id)
  return ok ? json(res, 200, { ok }) : fail(res, 404, 'not_found', 'chat not found')
}
