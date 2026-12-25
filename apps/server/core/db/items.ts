// Saved items: one row each, with its tags, text and files in tables of their
// own. Read straight from the database; nothing is kept in memory between calls.
import { randomUUID } from 'node:crypto'
import type { SQLInputValue, SQLOutputValue } from 'node:sqlite'
import { canonicalUrl } from '../../links/canonical.ts'
import type { ItemType } from '@kothai/api'
import { reanchor } from './annotations.ts'
import type { Highlight } from './annotations.ts'
import { liveFound } from './found.ts'
import type { Found } from './found.ts'
import { db, nextRev, transaction } from './open.ts'
import { dropPassages } from './passages.ts'

// A file in data/uploads. `id` stays the same when the file is replaced.
export interface StoredFile {
  id: string
  name: string
  ratio: number | null // width over height, so a card holds its shape before the picture loads
}

// 'typed' is a note from before Kothai saved links only: the person's own text.
// 'article' is a page kept with its formatting, 'file' the text of a PDF,
// 'transcript' what was said, with its times ('captions' is the same from
// before times were kept).
export type ContentSource = 'page' | 'captions' | 'typed' | 'article' | 'file' | 'transcript'

// The plain columns of an item, as code names them. Everything a patch may
// change; tags, text and files have functions of their own.
interface Columns {
  type: ItemType
  url: string | null
  title: string
  summary: string
  category: string
  note: string // the person's own words about it
  account: string | null
  siteTitle: string | null
  siteText: string | null
  siteName: string | null
  imageText: string | null // what the vision model saw in the picture
  imageSource: string | null // a picture still to be fetched after a failure that passes
  points: string // key points, one per line; '' for none
  tagsEdited: boolean
  createdAt: string
  importedAt: string | null
  // When each step last ran. Null means "not done yet".
  fetchedAt: string | null
  extractedAt: string | null
  glancedAt: string | null // read without its video (020)
  likely: boolean | null // looks to name something worth reading it for (021)
  labelledAt: string | null
  sortedAt: string | null // put in the spaces it belongs in, or found to belong in none (022)
  slidesCheckedAt: string | null
  pointedAt: string | null
  audioUrl: string | null // an episode's, on its own host
  audioSeconds: number | null
  audioNote: string | null // what to tell the person of it, such as why there is no transcript
  transcribedAt: string | null
  fetchTries: number
  clientId: string | null // the id the app gave the save, so its retry finds it
}

// What a list needs.
export interface ItemCard extends Columns {
  id: string
  updatedAt: string
  rev: number
  tags: string[]
  thumb: StoredFile | null
  original: StoredFile | null // the image or PDF as it was saved
  slides: StoredFile[]
  typed: string | null
  found: Found[] // the live ones, in the order the post gives them
  // Work a person is waiting to see is still on its way. A job that has failed
  // once or been put off does not count: its item stopped being "in progress"
  // for them, and the client polls for as long as anything does.
  pending: boolean
}

// What one item needs: the card, and its whole text.
export interface Item extends ItemCard {
  content: { source: ContentSource; text: string } | null
  problem: string | null // why its PDF could not be read
  highlights: Highlight[] // in text order, those no longer in the text last
}

export type NewItem = Pick<Columns, 'type' | 'url' | 'title'> &
  Partial<Omit<Columns, 'type' | 'url' | 'title'>> & { id?: string; tags?: string[] }
export type Patch = Partial<Omit<Columns, 'url'>>

const COLUMN: Record<keyof Columns, string> = {
  type: 'type',
  url: 'url',
  title: 'title',
  summary: 'summary',
  category: 'category',
  note: 'note',
  account: 'account',
  siteTitle: 'site_title',
  siteText: 'site_text',
  siteName: 'site_name',
  imageText: 'image_text',
  imageSource: 'image_source',
  points: 'points',
  tagsEdited: 'tags_edited',
  createdAt: 'created_at',
  importedAt: 'imported_at',
  fetchedAt: 'fetched_at',
  extractedAt: 'extracted_at',
  glancedAt: 'glanced_at',
  likely: 'likely',
  labelledAt: 'labelled_at',
  sortedAt: 'sorted_at',
  slidesCheckedAt: 'slides_checked_at',
  pointedAt: 'pointed_at',
  audioUrl: 'audio_url',
  audioSeconds: 'audio_seconds',
  audioNote: 'audio_note',
  transcribedAt: 'transcribed_at',
  fetchTries: 'fetch_tries',
  clientId: 'client_id',
}
const isColumn = (k: string): k is keyof Columns => k in COLUMN

const toSql = (v: string | number | boolean | null): SQLInputValue => (typeof v === 'boolean' ? Number(v) : v)

const text = (v: SQLOutputValue): string => String(v)
const maybe = (v: SQLOutputValue): string | null => (typeof v === 'string' ? v : null)
// Built by json_group_array/json_object in CARD below, so the shape is ours.
const list = <T>(v: SQLOutputValue): T[] => (typeof v === 'string' ? JSON.parse(v) : [])

// Deleted items too: whoever adds to its WHERE says which it wants.
const CARD = `SELECT i.*, c.source AS content_source, c.text AS content_text, t.id AS thumb_id, t.name AS thumb_name, t.ratio AS thumb_ratio,
  o.id AS original_id, o.name AS original_name,
  (SELECT json_group_array(tag) FROM (SELECT tag FROM item_tags WHERE item_id = i.id ORDER BY pos)) AS tags,
  (SELECT json_group_array(json_object('id', id, 'name', name, 'ratio', ratio))
     FROM (SELECT * FROM files WHERE item_id = i.id AND role = 'slide' ORDER BY pos)) AS slides,
  EXISTS (SELECT 1 FROM jobs WHERE item_id = i.id AND kind IN ('fetch', 'read', 'extract', 'label') AND attempts = 0
    AND run_after = 0) AS pending,
  CASE WHEN :whole THEN (SELECT error FROM jobs WHERE item_id = i.id AND kind = 'read' AND state = 'failed'
    ORDER BY id DESC LIMIT 1) END AS problem,
  CASE WHEN :whole THEN (SELECT json_group_array(
      json_object('id', id, 'quote', quote, 'start', start, 'end', "end", 'page', page))
    FROM (SELECT * FROM annotations WHERE item_id = i.id ORDER BY start IS NULL, start, created_at)) END AS highlights
  FROM items i LEFT JOIN files t ON t.item_id = i.id AND t.role = 'thumb'
    LEFT JOIN files o ON o.item_id = i.id AND o.role = 'original'
    LEFT JOIN contents c ON c.item_id = i.id AND (c.source = 'typed' OR :whole)
  WHERE i.user_id = :user`

function toCard(r: Record<string, SQLOutputValue>): ItemCard {
  return {
    id: text(r.id),
    // The schema's CHECK holds it to ItemType.
    type: text(r.type) as ItemType,
    url: maybe(r.url),
    title: text(r.title),
    summary: text(r.summary),
    category: text(r.category),
    note: text(r.note),
    account: maybe(r.account),
    siteTitle: maybe(r.site_title),
    siteText: maybe(r.site_text),
    siteName: maybe(r.site_name),
    imageText: maybe(r.image_text),
    imageSource: maybe(r.image_source),
    points: text(r.points),
    tagsEdited: r.tags_edited === 1,
    tags: list<string>(r.tags),
    createdAt: text(r.created_at),
    importedAt: maybe(r.imported_at),
    updatedAt: text(r.updated_at),
    rev: Number(r.rev),
    fetchedAt: maybe(r.fetched_at),
    extractedAt: maybe(r.extracted_at),
    glancedAt: maybe(r.glanced_at),
    likely: r.likely === null ? null : r.likely === 1,
    labelledAt: maybe(r.labelled_at),
    sortedAt: maybe(r.sorted_at),
    slidesCheckedAt: maybe(r.slides_checked_at),
    pointedAt: maybe(r.pointed_at),
    audioUrl: maybe(r.audio_url),
    audioSeconds: r.audio_seconds === null ? null : Number(r.audio_seconds),
    audioNote: maybe(r.audio_note),
    transcribedAt: maybe(r.transcribed_at),
    fetchTries: Number(r.fetch_tries),
    clientId: maybe(r.client_id),
    thumb: r.thumb_id
      ? {
          id: text(r.thumb_id),
          name: text(r.thumb_name),
          ratio: r.thumb_ratio === null ? null : Number(r.thumb_ratio),
        }
      : null,
    original: r.original_id ? { id: text(r.original_id), name: text(r.original_name), ratio: null } : null,
    slides: list<StoredFile>(r.slides),
    typed: r.content_source === 'typed' ? text(r.content_text) : null,
    found: liveFound(text(r.id)),
    pending: r.pending === 1,
  }
}

function toItem(r: Record<string, SQLOutputValue>): Item {
  const source = r.content_source as ContentSource | null
  return {
    ...toCard(r),
    content: source && { source, text: text(r.content_text) },
    problem: maybe(r.problem),
    highlights: list<Highlight>(r.highlights),
  }
}

const query = (userId: string, whole: boolean, rest: string, args: SQLInputValue[]) =>
  db()
    .prepare(`${CARD} ${rest}`)
    .all({ user: userId, whole: Number(whole) }, ...args)

// The queries behind every list. `rest` continues the WHERE clause. Cards
// leave out the text of articles, which is most of a library's size.
export const selectCards = (userId: string, rest: string, ...args: SQLInputValue[]): ItemCard[] =>
  query(userId, false, `AND i.deleted_at IS NULL ${rest}`, args).map(toCard)
export const selectItems = (userId: string, rest: string, ...args: SQLInputValue[]): Item[] =>
  query(userId, true, `AND i.deleted_at IS NULL ${rest}`, args).map(toItem)
// For the trash alone (trash.ts).
export const selectTrashed = (userId: string, rest: string): (ItemCard & { deletedAt: string })[] =>
  query(userId, false, `AND i.trashed = 1 ${rest}`, []).map(r => ({ ...toCard(r), deletedAt: text(r.deleted_at) }))

// Newest first by the date the item carries. Items saved or imported in the
// same moment keep the order they were added in, newest first: without a tie
// break, paging could show one twice and skip another.
export const listItems = (userId: string): ItemCard[] => selectCards(userId, 'ORDER BY i.created_at DESC, i.seq DESC')

export const countItems = (userId: string): number =>
  Number(db().prepare('SELECT count(*) AS n FROM items WHERE user_id = ? AND deleted_at IS NULL').get(userId)?.n)

export const getItem = (userId: string, id: string): Item | null => selectItems(userId, 'AND i.id = ?', id)[0] ?? null

export function addItem(userId: string, { id = randomUUID(), tags = [], ...columns }: NewItem): Item {
  return transaction(() => {
    const now = new Date().toISOString()
    const set: [string, SQLInputValue][] = [
      ['id', id],
      ['user_id', userId],
      ['canonical_url', columns.url ? canonicalUrl(columns.url) : null],
      ['updated_at', now],
      ['rev', nextRev()],
    ]
    for (const [k, v] of Object.entries({ createdAt: now, ...columns }))
      if (isColumn(k) && v !== undefined) set.push([COLUMN[k], toSql(v)])
    db()
      .prepare(`INSERT INTO items (${set.map(s => s[0])}) VALUES (${set.map(() => '?')})`)
      .run(...set.map(s => s[1]))
    writeTags(userId, id, tags)
    return existing(userId, id)
  })
}

// Only for an item this module has just written.
function existing(userId: string, id: string): Item {
  const item = getItem(userId, id)
  if (!item) throw new Error(`item ${id} is gone`)
  return item
}

// Marks an item changed for the feed. False when there is no such item.
export function touchItem(userId: string, id: string): boolean {
  return (
    db()
      .prepare('UPDATE items SET rev = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .run(nextRev(), new Date().toISOString(), id, userId).changes > 0
  )
}

export function patchItem(userId: string, id: string, patch: Patch): Item | null {
  return transaction(() => {
    const item = getItem(userId, id)
    if (!item) return null
    const set: [string, SQLInputValue][] = []
    for (const [k, v] of Object.entries(patch))
      if (isColumn(k) && v !== undefined && v !== item[k]) set.push([COLUMN[k], toSql(v)])
    if (!set.length) return item
    db()
      .prepare(`UPDATE items SET ${set.map(([c]) => `${c} = ?`)} WHERE id = ?`)
      .run(...set.map(s => s[1]), id)
    // A body paragraph's vector is made with the title in front, and its own
    // text does not change with it: left, the vectors kept matching the old
    // title after a re-tag. The index step that follows remakes them.
    if (patch.title !== undefined && patch.title !== item.title)
      db()
        .prepare(
          "DELETE FROM vectors WHERE user_id = ? AND passage_id IN (SELECT id FROM passages WHERE item_id = ? AND kind = 'body')",
        )
        .run(userId, id)
    // Nothing a client is sent: touched for it, a sort of the old saves had every
    // device fetch the whole library again.
    if (set.some(([column]) => column !== 'likely')) touchItem(userId, id)
    return existing(userId, id)
  })
}

function writeTags(userId: string, id: string, tags: string[]): void {
  const add = db().prepare('INSERT OR IGNORE INTO item_tags (user_id, item_id, pos, tag) VALUES (?, ?, ?, ?)')
  for (const [pos, tag] of tags.entries()) add.run(userId, id, pos, tag)
}

// `edited` marks the tags as the person's own from now on, including when they
// removed every one: labelling never writes tags over that.
export function setTags(userId: string, id: string, tags: string[], { edited }: { edited: boolean }): Item | null {
  return transaction(() => {
    const item = getItem(userId, id)
    if (!item) return null
    const same = item.tags.length === tags.length && item.tags.every((t, i) => t === tags[i])
    if (!same) {
      db().prepare('DELETE FROM item_tags WHERE item_id = ?').run(id)
      writeTags(userId, id, tags)
      touchItem(userId, id)
    }
    return patchItem(userId, id, edited ? { tagsEdited: true } : {})
  })
}

// An item holds one text. What a person typed is never replaced by a page.
export function setContent(userId: string, id: string, source: ContentSource, body: string): Item | null {
  return transaction(() => {
    const item = getItem(userId, id)
    if (!item) return null
    if (item.content?.source === 'typed' && source !== 'typed') return item
    if (item.content?.source === source && item.content.text === body) return item
    db()
      .prepare(
        `INSERT INTO contents (item_id, source, text, fetched_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (item_id) DO UPDATE SET source = excluded.source, text = excluded.text,
           fetched_at = excluded.fetched_at`,
      )
      .run(id, source, body, source === 'typed' ? null : new Date().toISOString())
    // The points stay until new ones replace them; only the step is owed again.
    if (item.content?.text !== body) {
      db().prepare('UPDATE items SET pointed_at = NULL WHERE id = ?').run(id)
      reanchor(userId, id, body)
    }
    touchItem(userId, id)
    return existing(userId, id)
  })
}

// Deletes for good, a live item or one in the trash (trash.ts, where a person's
// own delete puts it). deleted_at is now even for one trashed long ago: a
// device that was away has 90 days from here to learn of it.
//
// Leaves a marker, so a client that was away learns to drop the item, and
// nothing else: the marker is kept for 90 days and goes into backups, where the
// words of an item that has left the trash have no business being. Files on
// disk are the caller's (core/remove-item.ts), and so is membership in spaces.
// The client id goes too: its unique index would otherwise refuse that id's
// next save outright.
export function deleteItem(userId: string, id: string): boolean {
  return transaction(() => {
    const gone = db()
      .prepare(
        `UPDATE items SET deleted_at = ?, trashed = 0, rev = ?, url = NULL, canonical_url = NULL, client_id = NULL, title = '', summary = '',
           note = '', account = NULL, site_title = NULL, site_text = NULL, site_name = NULL, image_text = NULL,
           image_source = NULL, audio_url = NULL, audio_note = NULL, points = '', opened_at = NULL, kept_at = NULL
           WHERE id = ? AND user_id = ? AND (deleted_at IS NULL OR trashed = 1)`,
      )
      .run(new Date().toISOString(), nextRev(), id, userId).changes
    if (!gone) return false
    dropPassages(id)
    // Highlights and finds too: the row stays, so their cascade never fires.
    for (const table of ['item_tags', 'contents', 'files', 'jobs', 'annotations', 'found'])
      db().prepare(`DELETE FROM ${table} WHERE item_id = ?`).run(id)
    // For the same reason: what was asked about it is kept, as a chat of no save.
    db().prepare('UPDATE chats SET item_id = NULL WHERE item_id = ?').run(id)
    return true
  })
}
