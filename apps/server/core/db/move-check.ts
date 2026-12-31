// Proof that a moved library is the one it came from: everything written is
// read back and compared, field by field, with the old record itself. One
// difference stops the move.
import { readdirSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import * as chats from './chats.ts'
import { countItems, getItem } from './items.ts'
import type { Item } from './items.ts'
import { MoveError } from './old-format.ts'
import type { OldLibrary, OldNote } from './old-format.ts'
import {
  accountOf,
  contentOf,
  fileName,
  pictures,
  seenIn,
  typedText,
  typeOf,
  wasFetched,
  wasLabelled,
} from './old-note.ts'
import { db } from './open.ts'
import * as settings from './settings.ts'
import * as spaces from './spaces.ts'

export interface MoveReport {
  items: number
  tags: number
  distinctTags: number
  files: number
  missingFiles: string[] // already gone before the move
  missingChatFiles: string[] // the same, for pictures only an old chat refers to
  extraFiles: number // in uploads, but no item or chat refers to them
  spaces: { name: string; members: number; removed: number }[]
  ghostMembers: number // members whose note was deleted long ago
  chats: number
  messages: number
  orphanSources: number // quoted in a chat, deleted since
  retyped: number
  noLink: number
  neverFetched: number
  neverLabelled: number
  tagsEdited: number
  usageRows: number
}

const unique = (list: string[]): string[] => [...new Set(list)]

// Every field of a note that is moved, beside what it should now read as.
const NOTE: [string, (i: Item) => unknown, (n: OldNote) => unknown][] = [
  ['type', i => i.type, typeOf],
  ['link', i => i.url, n => n.url ?? null],
  ['title', i => i.title, n => n.title ?? ''],
  ['summary', i => i.summary, n => n.summary ?? ''],
  ['category', i => i.category, n => n.category ?? 'General'],
  ['own words', i => i.note, n => n.mindNote ?? ''],
  ['account', i => i.account, accountOf],
  ['site title', i => i.siteTitle, n => n.siteTitle ?? null],
  ['site text', i => i.siteText, n => n.siteDesc ?? null],
  ['site name', i => i.siteName, n => n.siteName ?? null],
  ['picture text', i => i.imageText ?? '', seenIn],
  ['owed picture', i => i.imageSource, n => n.thumbSrc ?? null],
  ['date', i => i.createdAt, n => n.createdAt],
  ['import date', i => i.importedAt, n => n.importedAt ?? null],
  ['tags', i => i.tags, n => unique(n.tags ?? [])],
  ['whose tags', i => i.tagsEdited, n => n.ai?.tagsEdited === true],
  ['text', i => i.content, contentOf],
  ['picture', i => i.thumb?.name ?? null, n => pictures(n).thumb],
  ['picture shape', i => i.thumb?.ratio ?? null, n => n.thumbRatio ?? null],
  ['slides', i => i.slides.map(f => f.name), n => pictures(n).slides],
  ['fetched', i => i.fetchedAt !== null, wasFetched],
  ['labelled', i => i.labelledAt !== null, wasLabelled],
  ['slides checked', i => i.slidesCheckedAt !== null, n => n.slidesFetched === true],
  ['fetch tries', i => i.fetchTries, n => n.metaTries ?? 0],
]

function same(got: unknown, want: unknown, what: string): void {
  if (!isDeepStrictEqual(got, want))
    throw new MoveError(`Your library could not be moved: ${what} did not arrive as it was. Nothing was changed.`)
}

export function check(u: string, from: OldLibrary): void {
  same(countItems(u), from.notes.length, 'the number of notes')
  const notes = new Set(from.notes.map(n => n.id))
  for (const n of from.notes) {
    const item = getItem(u, n.id)
    if (!item) throw new MoveError(`Your library could not be moved: note ${n.id} did not arrive. Nothing was changed.`)
    for (const [field, now, then] of NOTE) same(now(item), then(n), `the ${field} of note ${n.id}`)
  }

  const listed = spaces.all(u)
  same(
    listed.map(s => s.id),
    from.spaces.map(s => s.id).reverse(),
    'the list of spaces',
  )
  for (const s of from.spaces) {
    const got = spaces.get(u, s.id)
    const itemIds = unique(s.itemIds).filter(id => notes.has(id))
    const want = {
      id: s.id,
      createdAt: s.createdAt,
      name: s.name,
      tags: s.tags,
      itemIds,
      removedIds: unique(s.removedIds).filter(id => notes.has(id) && !itemIds.includes(id)),
      count: itemIds.length,
      auto: false,
      ...(s.parentId ? { parentId: s.parentId } : {}),
      ...(s.description ? { description: s.description } : {}),
      ...(s.canvas ? { canvas: s.canvas } : {}),
    }
    same(got, want, `the space "${s.name}"`)
  }

  same(
    chats.list(u).chats.map(c => c.id),
    from.chats.map(c => c.id).reverse(),
    'the list of chats',
  )
  for (const c of from.chats) {
    const got = chats.get(u, c.id)
    same([got?.title, got?.createdAt, got?.updatedAt], [c.title, c.createdAt, c.updatedAt], `the chat "${c.title}"`)
    same(
      got?.messages.map(m => [m.role, m.text, m.image?.name ?? null, m.createdAt, m.sources.map(quote)]),
      c.messages.map(m => [
        m.role,
        m.text ?? '',
        m.image ? fileName(m.image) : null,
        m.ts ?? null,
        (m.sources ?? []).map(quoted),
      ]),
      `the messages of the chat "${c.title}"`,
    )
  }
  if (from.settings) {
    const { models, configured, backups } = from.settings
    // 1.4 had no speech role. Its model is named at the next start (nameSpeech).
    const want = [{ ...models, speech: '' }, configured, backups]
    same([settings.get(u), settings.isConfigured(u), settings.backups(u).enabled], want, 'settings')
  }
  same(db().prepare('PRAGMA foreign_key_check').all().length, 0, 'every link between records')
}

// One quoted note as it now reads, beside what it was.
const quote = (s: chats.Source) => [
  ...[s.id, s.type, s.title, s.summary, s.category, s.url, s.note, s.account, s.siteTitle, s.siteText, s.siteName],
  ...[s.typed, s.tags, s.createdAt, s.score, s.thumb?.name ?? null, s.slides.map(f => f.name)],
]
const quoted = (n: OldNote) => [
  ...[n.id, typeOf(n), n.title ?? '', n.summary ?? '', n.category ?? 'General', n.url ?? null, n.mindNote ?? ''],
  ...[accountOf(n), n.siteTitle ?? null, n.siteDesc ?? null, n.siteName ?? null, typedText(n) || null, n.tags ?? []],
  ...[n.createdAt, n.score, pictures(n).thumb, pictures(n).slides],
]

export function describe(u: string, from: OldLibrary, uploadsDir: string): Omit<MoveReport, 'usageRows'> {
  const count = (sql: string) => Number(db().prepare(`SELECT count(*) AS n FROM ${sql}`).get()?.n)
  const names = (sql: string) =>
    unique(
      db()
        .prepare(`SELECT name FROM files WHERE ${sql}`)
        .all()
        .map(r => String(r.name)),
    )
  const onDisk = new Set(readdirSync(uploadsDir).filter(f => !f.startsWith('.')))
  const ofItems = names('item_id IS NOT NULL')
  const used = new Set(names('TRUE'))
  const notes = new Set(from.notes.map(n => n.id))
  const sources = from.chats.flatMap(c => c.messages.flatMap(m => m.sources ?? []))
  return {
    items: countItems(u),
    tags: count('item_tags'),
    distinctTags: count('(SELECT DISTINCT tag FROM item_tags)'),
    files: ofItems.length,
    missingFiles: ofItems.filter(f => !onDisk.has(f)),
    missingChatFiles: names('item_id IS NULL').filter(f => !onDisk.has(f)),
    extraFiles: [...onDisk].filter(f => !used.has(f)).length,
    spaces: from.spaces.map(s => {
      const got = spaces.get(u, s.id)
      return { name: s.name, members: got?.count ?? 0, removed: got?.removedIds.length ?? 0 }
    }),
    ghostMembers: from.spaces.flatMap(s => s.itemIds).filter(id => !notes.has(id)).length,
    chats: count('chats'),
    messages: count('chat_messages'),
    orphanSources: sources.filter(s => !notes.has(s.id)).length,
    retyped: from.notes.filter(n => n.type !== 'link' && n.type !== 'video').length,
    noLink: count('items WHERE url IS NULL'),
    neverFetched: count('items WHERE fetched_at IS NULL'),
    neverLabelled: count('items WHERE labelled_at IS NULL'),
    tagsEdited: count('items WHERE tags_edited = 1'),
  }
}
