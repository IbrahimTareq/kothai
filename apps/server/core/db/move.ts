// An existing library (data/kothai.db, as 1.4 left it) moved into the new
// database. The old file is only ever read. The new one is built beside where
// it will live and takes its name once every check has passed, so whatever
// goes wrong, the previous version of Kothai still works on the old one.
//
// Boot uses this once. A restore uses it for every backup made by 1.4.
import { randomUUID } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setSlides, setThumb } from './files.ts'
import { addItem, setContent } from './items.ts'
import { queueMissing } from './library.ts'
import { check, describe } from './move-check.ts'
import type { MoveReport } from './move-check.ts'
import { MoveError, readOldLibrary } from './old-format.ts'
import type { OldChat, OldNote, OldSpace } from './old-format.ts'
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
import { connect, db, nextRev, ownerId, transaction, withLibrary } from './open.ts'
import * as settings from './settings.ts'

export { MoveError }
export type { MoveReport }

export function moveLibrary(oldFile: string, newFile: string, uploadsDir: string): MoveReport {
  if (existsSync(newFile)) throw new MoveError('This library has already been moved.')
  const partial = `${newFile}.partial`
  const clean = () => {
    for (const end of ['', '-journal']) rmSync(partial + end, { force: true })
  }
  clean()
  // A log whose library.db was deleted, to move again, say. SQLite would play
  // it back over the new file, and the library just moved would open empty.
  for (const end of ['-wal', '-shm']) rmSync(newFile + end, { force: true })
  try {
    const old = new DatabaseSync(oldFile, { readOnly: true })
    let report: MoveReport
    try {
      report = fill(old, partial, uploadsDir)
    } finally {
      old.close()
    }
    checkWritten(partial, report)
    renameSync(partial, newFile)
    return report
  } catch (e) {
    clean()
    if (e instanceof MoveError) throw e
    const full = e instanceof Error && /disk is full|disk I\/O|ENOSPC/i.test(e.message)
    throw new MoveError(
      full
        ? 'There is not enough free disk space to move your library. Nothing was changed: free some space and start Kothai again.'
        : `Your library could not be moved: ${e instanceof Error ? e.message : e}. Nothing was changed, and the previous version of Kothai still works.`,
      { cause: e },
    )
  }
}

// The file itself, as it is on the disk, once nothing holds it open. The other
// checks ran before the last of it was written.
function checkWritten(file: string, report: MoveReport): void {
  const d = new DatabaseSync(file, { readOnly: true })
  try {
    const sound = d.prepare('PRAGMA quick_check').get()?.quick_check === 'ok'
    if (!sound || d.prepare('SELECT count(*) AS n FROM items').get()?.n !== report.items)
      throw new MoveError('Your library could not be moved: the new file was not written whole. Nothing was changed.')
  } finally {
    d.close()
  }
}

// Writes the new library into `partial` and checks it.
function fill(old: DatabaseSync, partial: string, uploadsDir: string): MoveReport {
  const from = readOldLibrary(old)
  const to = connect(partial, { log: false })
  try {
    return withLibrary(to, () =>
      transaction(() => {
        const u = ownerId()
        for (const n of from.notes) writeNote(u, n)
        writeSpaces(u, from.spaces)
        for (const c of from.chats) writeChat(u, c)
        if (from.settings) {
          settings.save(u, from.settings)
          if (from.settings.onDevice) db().exec("INSERT INTO meta VALUES ('was_on_device', '1')")
        }
        const usageRows = copyUsage(u, old)
        queueMissing(u)
        check(u, from)
        return { ...describe(u, from, uploadsDir), usageRows }
      }),
    )
  } finally {
    to.close()
  }
}

// ---- notes --------------------------------------------------------------------

function writeNote(u: string, n: OldNote): void {
  // When a step ran was never recorded, only that it had.
  const now = new Date().toISOString()
  addItem(u, {
    id: n.id,
    type: typeOf(n),
    url: n.url ?? null,
    title: n.title ?? '',
    summary: n.summary ?? '',
    category: n.category ?? 'General',
    note: n.mindNote ?? '',
    account: accountOf(n),
    siteTitle: n.siteTitle ?? null,
    siteText: n.siteDesc ?? null,
    siteName: n.siteName ?? null,
    imageText: seenIn(n) || null,
    imageSource: n.thumbSrc ?? null,
    tags: n.tags ?? [],
    tagsEdited: Boolean(n.ai?.tagsEdited),
    createdAt: n.createdAt,
    importedAt: n.importedAt ?? null,
    fetchedAt: wasFetched(n) ? now : null,
    describedAt: seenIn(n) ? now : null,
    labelledAt: wasLabelled(n) ? now : null,
    slidesCheckedAt: n.slidesFetched ? now : null,
    fetchTries: n.metaTries ?? 0,
  })
  const content = contentOf(n)
  if (content) setContent(u, n.id, content.source, content.text)
  const { thumb, slides } = pictures(n)
  if (thumb) setThumb(u, n.id, { name: thumb, ratio: n.thumbRatio ?? null })
  if (slides.length) setSlides(u, n.id, slides)
}

// ---- spaces and chats ---------------------------------------------------------

function writeSpaces(u: string, list: OldSpace[]): void {
  const add = db().prepare(
    `INSERT INTO spaces (id, user_id, name, description, rule_tags, canvas, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  // Only for a note that still exists: 1.4 could keep a member whose import
  // had been undone.
  const file = db().prepare(
    'INSERT OR IGNORE INTO space_items (space_id, item_id, state, pos) SELECT ?, id, ?, ? FROM items WHERE id = ?',
  )
  for (const s of list) {
    add.run(
      s.id,
      u,
      s.name,
      s.description ?? null,
      JSON.stringify(s.tags),
      s.canvas ? JSON.stringify(s.canvas) : null,
      s.createdAt,
      nextRev(),
    )
    for (const [state, ids] of [
      ['in', s.itemIds],
      ['removed', s.removedIds],
    ] as const)
      for (const [i, id] of ids.entries()) file.run(s.id, state, ids.length - i, id)
  }
  // After all of them exist, since a space may come before its parent.
  for (const s of list)
    if (s.parentId) db().prepare('UPDATE spaces SET parent_id = ? WHERE id = ?').run(s.parentId, s.id)
}

function writeChat(u: string, c: OldChat): void {
  const pos = Number(db().prepare('SELECT coalesce(max(pos), 0) + 1 AS n FROM chats').get()?.n)
  db()
    .prepare('INSERT INTO chats (id, user_id, title, created_at, updated_at, pos) VALUES (?, ?, ?, ?, ?, ?)')
    .run(c.id, u, c.title, c.createdAt, c.updatedAt, pos)
  const add = db().prepare(
    'INSERT INTO chat_messages (id, chat_id, pos, role, text, sources, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  for (const [i, m] of c.messages.entries()) {
    const id = randomUUID()
    add.run(id, c.id, i + 1, m.role, m.text ?? '', null, m.ts ?? null)
    if (m.image) addFile(u, id, 0, fileName(m.image))
    const sources = (m.sources ?? []).map(s => quoted(u, id, s))
    if (m.sources) db().prepare('UPDATE chat_messages SET sources = ? WHERE id = ?').run(JSON.stringify(sources), id)
  }
}

function addFile(u: string, messageId: string, pos: number, name: string): string {
  const id = randomUUID()
  db()
    .prepare("INSERT INTO files (id, user_id, message_id, role, pos, name) VALUES (?, ?, ?, 'chat', ?, ?)")
    .run(id, u, messageId, pos, name)
  return id
}

// A quoted note in the shape chats keep now. Its pictures become file ids: the
// item's own while it exists, or files of this message once it is gone. Those
// start at 1, because 0 is the picture attached to a question.
function quoted(u: string, messageId: string, n: OldNote) {
  const ofItem = db().prepare('SELECT id FROM files WHERE item_id = ? AND name = ?')
  const file = (name: string) => {
    const own = ofItem.get(n.id, name)
    if (own) return String(own.id)
    const next = db().prepare('SELECT coalesce(max(pos), 0) + 1 AS n FROM files WHERE message_id = ?').get(messageId)
    return addFile(u, messageId, Number(next?.n), name)
  }
  const { thumb, slides } = pictures(n)
  const item = {
    id: n.id,
    type: typeOf(n),
    url: n.url ?? null,
    title: n.title ?? '',
    summary: n.summary ?? '',
    category: n.category ?? 'General',
    note: n.mindNote ?? '',
    account: accountOf(n),
    siteTitle: n.siteTitle ?? null,
    siteText: n.siteDesc ?? null,
    siteName: n.siteName ?? null,
    typed: typedText(n) || null,
    tags: n.tags ?? [],
    createdAt: n.createdAt,
    ...(n.score === undefined ? {} : { score: n.score }),
  }
  return { ...item, thumb: thumb ? file(thumb) : null, slides: slides.map(file) }
}

function copyUsage(u: string, old: DatabaseSync): number {
  if (!old.prepare("SELECT 1 FROM sqlite_master WHERE name = 'ai_usage'").get()) return 0
  const columns = `at, step, triggered_by, provider, model, ok, status, input_tokens, output_tokens, cached_tokens,
    reasoning_tokens, cost_usd, ms`
  const rows = old.prepare(`SELECT ${columns} FROM ai_usage ORDER BY id`).all()
  const add = db().prepare(
    `INSERT INTO ai_usage (user_id, ${columns}) VALUES (${Array.from({ length: 14 }, () => '?')})`,
  )
  for (const r of rows) add.run(u, ...Object.values(r))
  return rows.length
}
