import type { IncomingMessage, ServerResponse } from 'node:http'
import * as chats from '../core/db/chats.ts'
import { ownerId } from '../core/db/open.ts'
import { toChat } from '../note-shape.ts'
import { json, readBody } from '../lib/http.ts'

// readBody hands back `unknown` — the body is whatever the client posted, and
// nothing has checked it. Narrowed here rather than annotated away.
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

const MAX_PAGE = 200

export function handleChats(res: ServerResponse, query: URLSearchParams): void {
  const num = (v: string | null, fallback: number) => (/^\d+$/.test(v ?? '') ? Number(v) : fallback)
  const offset = num(query?.get('offset'), 0)
  const limit = Math.min(num(query?.get('limit'), 0) || MAX_PAGE, MAX_PAGE)
  json(res, 200, chats.list(ownerId(), { offset, limit }))
}
export function handleChat(res: ServerResponse, id: string) {
  const chat = chats.get(ownerId(), id)
  return chat ? json(res, 200, { chat: toChat(chat) }) : json(res, 404, { error: 'chat not found' })
}

export async function handleRenameChat(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const body: unknown = await readBody(req)
  const chat = chats.rename(ownerId(), id, isRecord(body) ? body.title : undefined)
  return chat
    ? json(res, 200, { chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt } })
    : json(res, 400, { error: 'chat not found, or the title was empty' })
}
export function handleDeleteChat(res: ServerResponse, id: string) {
  const ok = chats.remove(ownerId(), id)
  return json(res, ok ? 200 : 404, { ok })
}
