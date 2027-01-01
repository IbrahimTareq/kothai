// Ask conversations, each its asker's own: `userId` here is who asked, not whose
// library it was asked of. Each answer keeps the items it cited, and the passages it
// was given of them, as they were when it was given, so an old chat still reads
// properly, and opens what it cites, after one is edited or deleted.
import type { ChatSummary, Did, SourcePassage, Shown } from '@kothai/api'
import { randomUUID } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import { fileFor } from './files.ts'
import { db, transaction } from './open.ts'
import type { Item, ItemCard, StoredFile } from './items.ts'

// What a card shows of a cited item.
const SNAPSHOT = [
  'id',
  'type',
  'url',
  'title',
  'summary',
  'category',
  'note',
  'account',
  'siteTitle',
  'siteText',
  'siteName',
  'typed',
  'tags',
  'createdAt',
] as const
export type Source = Pick<ItemCard, (typeof SNAPSHOT)[number] | 'thumb' | 'slides'> & {
  score?: number
  passages?: SourcePassage[]
}

// What was filed (Shown.did), by item: what undoing it needs. Kept with the
// answer, and never sent.
export interface FiledItems {
  spaces: { id: string; added: string[]; wereOut: string[] }[]
  tagged: { id: string; tags: string[]; edited: boolean }[]
}
type StoredShow = Shown & { items?: FiledItems }

export interface ChatMessage {
  role: 'user' | 'ai'
  text: string
  image: StoredFile | null
  sources: Source[]
  show: Shown | null
  createdAt: string | null
}
export interface Chat extends Omit<ChatSummary, 'questions'> {
  itemId: string | null // the save it is about, though it is in the trash
  messages: ChatMessage[]
}

const MAX_TITLE = 80

// A question can run past the limit. Cut at a word and marked as cut: sliced at
// the eightieth character, a chat was listed as "…and tell me what is mis".
function titleFrom(question: string): string {
  if (question.length <= MAX_TITLE) return question
  const cut = question.slice(0, MAX_TITLE - 1)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`
}

// Stored by file id and read back through `files`, so a picture that is gone
// reads as no picture instead of a broken one.
type StoredSource = Omit<Source, 'thumb' | 'slides'> & { thumb: string | null; slides: string[] }

function snapshot(item: Source | Item): StoredSource {
  const picked = Object.fromEntries(SNAPSHOT.map(k => [k, item[k]])) as Pick<Source, (typeof SNAPSHOT)[number]>
  return {
    ...picked,
    ...('score' in item && item.score !== undefined ? { score: item.score } : {}),
    ...('passages' in item && item.passages ? { passages: item.passages } : {}),
    thumb: item.thumb?.id ?? null,
    slides: item.slides.map(s => s.id),
  }
}

const sent = ({ items: _, ...show }: StoredShow): Shown => show

function toMessage(userId: string, r: Record<string, SQLOutputValue>): ChatMessage {
  const stored: StoredSource[] = r.sources ? JSON.parse(String(r.sources)) : []
  return {
    role: r.role === 'ai' ? 'ai' : 'user',
    text: String(r.text ?? ''),
    image: r.image === null ? null : fileFor(userId, String(r.image)),
    createdAt: r.created_at === null ? null : String(r.created_at),
    show: r.show === null ? null : sent(JSON.parse(String(r.show))),
    sources: stored.map(s => ({
      ...s,
      thumb: s.thumb ? fileFor(userId, s.thumb) : null,
      slides: s.slides.map(f => fileFor(userId, f)).filter(f => f !== null),
    })),
  }
}

// With the save each is about, unless that has gone, to the trash or for good.
const CHATS = `SELECT c.*, i.id AS about, coalesce(nullif(i.site_title, ''), i.title) AS about_title
  FROM chats c LEFT JOIN items i ON i.id = c.item_id AND i.deleted_at IS NULL`
const aboutOf = (r: Record<string, SQLOutputValue>): ChatSummary['item'] =>
  r.about === null ? null : { id: String(r.about), title: String(r.about_title) }

function toChat(r: Record<string, SQLOutputValue>): Chat {
  return {
    item: aboutOf(r),
    itemId: r.item_id === null ? null : String(r.item_id),
    id: String(r.id),
    title: String(r.title),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    messages: db()
      .prepare(
        `SELECT m.*, (SELECT id FROM files WHERE message_id = m.id AND role = 'chat' AND pos = 0) AS image
           FROM chat_messages m WHERE chat_id = ? ORDER BY pos`,
      )
      .all(String(r.id))
      .map(m => toMessage(String(r.user_id), m)),
  }
}

export const all = (userId: string): Chat[] =>
  db().prepare(`${CHATS} WHERE c.user_id = ? ORDER BY c.pos DESC`).all(userId).map(toChat)

export function get(userId: string, id: string): Chat | null {
  const row = db().prepare(`${CHATS} WHERE c.id = ? AND c.user_id = ?`).get(id, userId)
  return row ? toChat(row) : null
}

// Without the messages, most recently used first. `before` is the `next` of the
// page ahead: a chat used since has moved to the front, and is not shown twice.
// `itemId`: only those about that save.
export function list(
  userId: string,
  {
    before = null,
    limit = Infinity,
    itemId = null,
  }: { before?: number | null; limit?: number; itemId?: string | null } = {},
): { total: number; chats: ChatSummary[]; next: number | null } {
  const rows = db()
    .prepare(
      `${CHATS.replace('c.*,', "c.*, (SELECT count(*) FROM chat_messages WHERE chat_id = c.id AND role = 'user') AS questions,")}
         WHERE c.user_id = ?1 AND c.pos < coalesce(?2, 9e15) AND (?3 IS NULL OR c.item_id = ?3)
         ORDER BY c.pos DESC LIMIT ?4`,
    )
    .all(userId, before, itemId, Number.isFinite(limit) ? limit + 1 : -1)
  const page = rows.slice(0, limit)
  return {
    total: Number(
      db()
        .prepare('SELECT count(*) AS n FROM chats WHERE user_id = ?1 AND (?2 IS NULL OR item_id = ?2)')
        .get(userId, itemId)?.n,
    ),
    next: rows.length > limit ? Number(page[page.length - 1].pos) : null,
    chats: page.map(r => ({
      id: String(r.id),
      title: String(r.title),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      questions: Number(r.questions),
      item: aboutOf(r),
    })),
  }
}

// The tail of a chat, for the answer prompt and for finding what a follow-up
// is about. The cited items are dropped: replaying them would put stale,
// unranked evidence beside what this question actually found.
export function recentMessages(
  userId: string,
  id: string | null | undefined,
  turns = 3,
): { role: ChatMessage['role']; text: string }[] {
  const chat = id ? get(userId, id) : null
  if (!chat) return []
  return chat.messages.slice(-turns * 2).map(m => ({
    role: m.role,
    // Its one line names none of them, and "the second one" is about the cards.
    text: m.show ? `${m.text} (Shown: ${m.sources.map((s, i) => `${i + 1}. ${s.title}`).join('; ')})` : m.text,
  }))
}

const nextPos = (userId: string): number =>
  Number(db().prepare('SELECT coalesce(max(pos), 0) + 1 AS n FROM chats WHERE user_id = ?').get(userId)?.n)

// Adds a question and its answer, starting a chat when `chatId` names none, about
// `itemId` if that is given, and moves the chat to the front.
export function appendExchange(
  userId: string,
  chatId: string | null,
  asked: { text: string; image?: string | null },
  answer: { text: string; sources?: (Source | Item)[]; show?: StoredShow },
  itemId: string | null = null,
): Chat {
  return transaction(() => {
    const now = new Date().toISOString()
    let id = chatId && get(userId, chatId) ? chatId : null
    if (!id) {
      id = randomUUID()
      db()
        .prepare(
          'INSERT INTO chats (id, user_id, title, created_at, updated_at, pos, item_id) VALUES (?, ?, ?, ?, ?, 0, ?)',
        )
        .run(id, userId, titleFrom(asked.text || 'Image question'), now, now, itemId)
    }
    const add = db().prepare(
      `INSERT INTO chat_messages (id, chat_id, pos, role, text, sources, created_at, show)
       VALUES (?, ?, (SELECT coalesce(max(pos), 0) + 1 FROM chat_messages WHERE chat_id = ?), ?, ?, ?, ?, ?)`,
    )
    const question = randomUUID()
    add.run(question, id, id, 'user', asked.text, null, now, null)
    if (asked.image)
      db()
        .prepare("INSERT INTO files (id, user_id, message_id, role, name) VALUES (?, ?, ?, 'chat', ?)")
        .run(randomUUID(), userId, question, asked.image)
    const sources = JSON.stringify((answer.sources ?? []).map(snapshot))
    const show = answer.show ? JSON.stringify(answer.show) : null
    add.run(randomUUID(), id, id, 'ai', answer.text, sources, now, show)
    db().prepare('UPDATE chats SET updated_at = ?, pos = ? WHERE id = ?').run(now, nextPos(userId), id)
    const chat = get(userId, id)
    if (!chat) throw new Error('the chat is gone')
    return chat
  })
}

// The answer that filed saves under this id, whichever chat it is in.
const FILED = `FROM chat_messages m JOIN chats c ON c.id = m.chat_id
  WHERE c.user_id = ? AND json_extract(m.show, '$.did.id') = ?`

export function filing(userId: string, id: string): { did: Did; items: FiledItems } | null {
  const row = db().prepare(`SELECT m.show ${FILED}`).get(userId, id)
  const { did, items }: StoredShow = row ? JSON.parse(String(row.show)) : { all: null }
  return did && items ? { did, items } : null
}

export function setUndone(userId: string, id: string): void {
  db()
    .prepare(
      `UPDATE chat_messages SET show = json_set(show, '$.did.undone', json('true')) WHERE id IN (SELECT m.id ${FILED})`,
    )
    .run(userId, id)
}

// The title is otherwise the first question, a poor label for a thread that
// wandered.
export function rename(userId: string, id: string, title: unknown): Chat | null {
  const next = String(title || '')
    .trim()
    .slice(0, MAX_TITLE)
  if (!next) return null
  db()
    .prepare('UPDATE chats SET title = ?, updated_at = ?, pos = ? WHERE id = ? AND user_id = ?')
    .run(next, new Date().toISOString(), nextPos(userId), id, userId)
  return get(userId, id)
}

// Answers the names of the pictures its questions were asked with, for
// removeUnused, or null when there is no such chat.
export const remove = (userId: string, id: string): string[] | null =>
  transaction(() => {
    const pictures = db()
      .prepare('SELECT name FROM files WHERE message_id IN (SELECT id FROM chat_messages WHERE chat_id = ?)')
      .all(id)
      .map(r => String(r.name))
    return db().prepare('DELETE FROM chats WHERE id = ? AND user_id = ?').run(id, userId).changes ? pictures : null
  })
