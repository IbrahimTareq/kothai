// Passages: the pieces of an item that search looks at, their word index, and
// their vectors. What the pieces are is decided in understand/passages.ts.
import type { Passage as ApiPassage } from '@kothai/api'
import { packVector } from '../../data/embedding.ts'
import { toIndex } from '../../find/words.ts'
import { db, transaction } from './open.ts'

export interface Passage {
  kind: 'card' | 'note' | 'image' | 'body' | 'highlight' | 'found'
  text: string
  foundId?: number // found passages only: the find it tells of
  at?: number // where it starts in contents.text as stored; only body pieces
  page?: number
}

// The word index keeps no copy of the text, so nothing removes its rows by
// itself: they go here, with the passages they belong to, or a search would
// answer with passages that no longer exist.
function drop(where: string, ...args: (string | number)[]): void {
  db()
    .prepare(`DELETE FROM passage_words WHERE rowid IN (SELECT id FROM passages WHERE ${where})`)
    .run(...args)
  db()
    .prepare(`DELETE FROM passages WHERE ${where}`)
    .run(...args)
}

export const indexWords = (passageId: number, userId: string, text: string): void =>
  void db()
    .prepare('INSERT INTO passage_words (rowid, owner, text) VALUES (?, ?, ?)')
    .run(passageId, userId, toIndex(text))

export const dropPassages = (itemId: string): void => drop('item_id = ?', itemId)

// Before replaceFound: its delete takes these passages with it by the cascade on
// found_id, in SQL, past drop(), and their rows in the word index were left
// answering for passages that no longer exist.
export const dropFoundPassages = (itemId: string): void => drop("item_id = ? AND kind = 'found'", itemId)

// Makes an item's passages these. One whose text has not changed is left
// alone and keeps its vector, so a new note on a long article does not pay for
// the article again; only where it is may have moved. A found passage is kept
// only for the same find: its found row may have been replaced by one that
// says the same, and the old id would then point at nothing. Nothing is
// written for an item that has been deleted.
export function replacePassages(userId: string, itemId: string, passages: Passage[]): void {
  transaction(() => {
    const live = db().prepare('SELECT 1 FROM items WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    if (!live.get(itemId, userId)) return
    const key = (kind: unknown, foundId: unknown, text: unknown) => `${kind}\n${foundId ?? ''}\n${text}`
    const have = new Map(
      db()
        .prepare('SELECT id, kind, found_id, text FROM passages WHERE item_id = ?')
        .all(itemId)
        .map(r => [key(r.kind, r.found_id, r.text), Number(r.id)]),
    )
    const move = db().prepare('UPDATE passages SET pos = ?, page = ?, at = ?, found_id = ? WHERE id = ?')
    const add = db().prepare(
      'INSERT INTO passages (user_id, item_id, kind, pos, text, page, at, found_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const [pos, p] of passages.entries()) {
      const place = [p.page ?? null, p.at ?? null, p.foundId ?? null]
      const k = key(p.kind, p.foundId, p.text)
      const kept = have.get(k)
      if (kept !== undefined) {
        move.run(pos, ...place, kept)
        have.delete(k)
      } else indexWords(Number(add.run(userId, itemId, p.kind, pos, p.text, ...place).lastInsertRowid), userId, p.text)
    }
    for (const id of have.values()) drop('id = ?', id)
  })
}

// An item's passages and where each is: what a citation opens (spec decision 2).
export const passagesOf = (userId: string, itemId: string): ApiPassage[] =>
  db()
    .prepare('SELECT id, kind, text, at, page, found_id FROM passages WHERE user_id = ? AND item_id = ? ORDER BY pos')
    .all(userId, itemId)
    .map(r => ({
      id: Number(r.id),
      kind: String(r.kind),
      text: String(r.text),
      at: r.at === null ? null : Number(r.at),
      page: r.page === null ? null : Number(r.page),
      foundId: r.found_id === null ? null : Number(r.found_id),
    }))

export const itemsWithoutPassages = (userId: string): string[] =>
  db()
    .prepare(
      `SELECT id FROM items i WHERE user_id = ? AND deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM passages WHERE item_id = i.id)`,
    )
    .all(userId)
    .map(r => String(r.id))

export const withoutVector = (itemId: string, model: string): { id: number; kind: Passage['kind']; text: string }[] =>
  db()
    .prepare(
      `SELECT id, kind, text FROM passages p WHERE item_id = ? AND NOT EXISTS
         (SELECT 1 FROM vectors v WHERE v.user_id = p.user_id AND v.model = ? AND v.passage_id = p.id) ORDER BY pos`,
    )
    .all(itemId, model)
    .map(r => ({ id: Number(r.id), kind: r.kind as Passage['kind'], text: String(r.text) }))

// The passage may have gone while its vector was being made, and its number been
// given to the next one saved, which then kept a vector of something else for
// good. So it has to say the same still. So does the title it was made with,
// where it had one: a re-tag during the call would otherwise have its delete
// (patchItem) undone by a vector of the old title.
export function saveVector(
  passage: { id: number; text: string; title?: string },
  model: string,
  vector: number[],
): void {
  const v = packVector(vector)
  if (v)
    db()
      .prepare(
        `INSERT OR REPLACE INTO vectors (user_id, model, passage_id, v) SELECT user_id, ?1, id, ?2 FROM passages p
           WHERE id = ?3 AND text = ?4 AND (?5 IS NULL OR EXISTS (SELECT 1 FROM items WHERE id = p.item_id AND title = ?5))`,
      )
      .run(model, v, passage.id, passage.text, passage.title ?? null)
}

// Once every item has been through the new model, the old one's vectors go.
export function dropOtherVectors(userId: string, model: string): void {
  const left = db()
    .prepare("SELECT 1 FROM jobs WHERE user_id = ? AND kind = 'index' AND state <> 'failed' LIMIT 1")
    .get(userId)
  if (left) return
  for (const table of ['vectors', 'tag_vectors'])
    db().prepare(`DELETE FROM ${table} WHERE user_id = ? AND model <> ?`).run(userId, model)
}

// Whether the library still has something to embed for this model. Not what it
// has refused before: that is kept as a failed job, for the person to retry.
export const lacksVectors = (userId: string, model: string): boolean =>
  db()
    .prepare(
      `SELECT 1 FROM passages p WHERE user_id = ?1
         AND NOT EXISTS (SELECT 1 FROM vectors v WHERE v.user_id = ?1 AND v.model = ?2 AND v.passage_id = p.id)
         AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = p.item_id AND j.kind = 'index' AND j.state = 'failed')
       LIMIT 1`,
    )
    .get(userId, model) !== undefined
