// The library copied out to a file, and a copy put back in place of it. The
// archive around the file, with the pictures, is made in backups.ts.
import { DatabaseSync } from 'node:sqlite'
import { checkNesting, MoveError } from './old-format.ts'
import { connect, db, nextRev, transaction } from './open.ts'
import { countItems } from './items.ts'
import { clearLibrary, queueMissing } from './library.ts'
import { indexWords } from './passages.ts'

// VACUUM INTO takes its target as a string literal only. The name is ours, so
// the only part anyone else chose is the data directory's, in which a quote
// would otherwise break the statement.
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`

// One consistent copy of the live library, taken while it runs. A backup holds
// what was saved, the trash included, and never the way in: no address, no
// password hash, no session, key, reset link or invitation (all only hashes, but
// each one opens). Nor jobs, which belong to the server that queued them. Vacuumed again
// afterwards, because the bytes of what has left the trash otherwise stay in
// the file for anyone to find. The word index is rewritten for the same reason:
// it keeps the words of what was deleted until it next tidies itself.
export function copyLibraryTo(file: string): void {
  db().exec(`VACUUM INTO ${literal(file)}`)
  const copy = new DatabaseSync(file)
  try {
    copy.exec(`UPDATE users SET email = NULL, password_hash = NULL; DELETE FROM sessions; DELETE FROM invites;
      DELETE FROM jobs;
      INSERT INTO passage_words (passage_words) VALUES ('optimize'); VACUUM`)
  } finally {
    copy.close()
  }
}

// Whether a bare database is from 1.4 or before.
export function isOldLibrary(file: string): boolean {
  let d: DatabaseSync | undefined
  try {
    d = new DatabaseSync(file, { readOnly: true })
    return d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'notes'").get() !== undefined
  } catch {
    return false // damaged: checkLibraryFile says so
  } finally {
    d?.close()
  }
}

// Before anything is replaced: a backup that cannot be read must fail while the
// library is still whole. Also brings one from an older version up to date.
export function checkLibraryFile(file: string): void {
  let copy: DatabaseSync | undefined
  try {
    copy = connect(file, { log: false })
    const sound =
      copy.prepare('PRAGMA quick_check').get()?.quick_check === 'ok' && !copy.prepare('PRAGMA foreign_key_check').get()
    if (!sound) throw new Error('damaged')
    // A name is joined to the uploads folder, to be served and to be deleted.
    const outside = copy
      .prepare('SELECT name FROM files')
      .all()
      .find(r => !/^[^/\\.][^/\\]*$/.test(String(r.name)))
    if (outside) throw new MoveError('The backup has a picture that is not where pictures are kept.')
    const spaces = copy.prepare('SELECT id, parent_id FROM spaces WHERE deleted_at IS NULL').all()
    checkNesting(
      spaces.map(r => ({ id: String(r.id), parentId: r.parent_id === null ? undefined : String(r.parent_id) })),
    )
  } catch (e) {
    if (e instanceof MoveError || (e instanceof Error && /newer version/.test(e.message))) throw e
    throw new MoveError("The backup's database is damaged, or is not a Kothai library.", { cause: e })
  } finally {
    copy?.close()
  }
}

// Puts the library in `file` in place of this one, as one change: it is wholly
// the backup's or wholly what it was. Everything in it becomes this user's, but
// for the chats of the people they share it with;
// their settings, and the record of AI calls, stay as they are here. Counts
// what came back, but not what came back to the trash.
export function replaceLibrary(userId: string, file: string): { items: number; spaces: number; chats: number } {
  db().prepare('ATTACH DATABASE ? AS backup').run(file)
  try {
    return transaction(() => {
      // A space can come before its parent.
      db().exec('PRAGMA defer_foreign_keys = ON')
      clearLibrary(userId)
      const rev = nextRev()
      const copy = (table: string, columns: string, rest: string, own: Record<string, string | number> = {}) =>
        Number(
          db()
            .prepare(
              `INSERT INTO main.${table} (${[...Object.keys(own), columns]})
                 SELECT ${[...Object.keys(own).map(() => '?'), columns]} FROM backup.${table} ${rest}`,
            )
            .run(...Object.values(own)).changes,
        )
      const user = { user_id: userId }
      // The trash too, as trash and still deleted when it was. The tables below
      // hold its tags, text and files, and copying those without their item
      // failed the whole restore. A marker of one deleted for good has none.
      copy(
        'items',
        `id, type, url, canonical_url, title, summary, category, note, account, site_title, site_text, site_name,
           image_text, image_source, tags_edited, created_at, imported_at, updated_at, fetched_at, extracted_at,
           labelled_at, slides_checked_at, fetch_tries, points, pointed_at, deleted_at, trashed, opened_at, kept_at,
           audio_url, audio_seconds, audio_note, transcribed_at, glanced_at, likely, sorted_at`,
        'WHERE deleted_at IS NULL OR trashed = 1 ORDER BY seq',
        { ...user, rev },
      )
      copy('item_tags', 'item_id, pos, tag', '', user)
      copy('contents', 'item_id, source, text, fetched_at', '')
      copy('annotations', 'id, item_id, quote, prefix, suffix, start, "end", page, created_at', '', user)
      const spaces = copy(
        'spaces',
        'id, parent_id, name, description, rule_tags, canvas, created_at, auto',
        'WHERE deleted_at IS NULL ORDER BY seq',
        { ...user, rev },
      )
      copy('space_items', 'space_id, item_id, state, pos', '')
      // A member's chats were private to them. They come back to whoever is still
      // here; one who is not leaves theirs in the backup, or restoring would show
      // the owner what someone else had asked.
      const members = 'SELECT id FROM main.users WHERE library IS NOT NULL'
      const gone = `SELECT id FROM backup.users WHERE library IS NOT NULL AND id NOT IN (${members})`
      const chats = copy(
        'chats',
        'id, title, created_at, updated_at, pos, item_id',
        `WHERE user_id NOT IN (${gone})`,
        user,
      )
      db().exec(`UPDATE main.chats SET user_id = b.user_id FROM backup.chats b
        WHERE b.id = chats.id AND b.user_id IN (${members})`)
      db().exec('UPDATE main.chats SET item_id = NULL WHERE item_id NOT IN (SELECT id FROM main.items)')
      copy(
        'chat_messages',
        'id, chat_id, pos, role, text, sources, created_at, show',
        'WHERE chat_id IN (SELECT id FROM main.chats)',
      )
      copy(
        'files',
        'id, item_id, message_id, role, pos, name, ratio',
        'WHERE message_id IS NULL OR message_id IN (SELECT id FROM main.chat_messages)',
        user,
      )
      db().exec(`UPDATE main.files SET user_id = c.user_id FROM main.chat_messages m JOIN main.chats c ON c.id = m.chat_id
        WHERE m.id = files.message_id`)
      // Removed finds too: they are what keeps a find the person removed from
      // coming back when the save is read again. Numbered afresh: found.id is one
      // sequence for every user of the install, and a restore into one account
      // must not collide with another's rows. So passages find theirs by place.
      copy(
        'found',
        'item_id, kind, pos, name, city, details, seen_in, frame_at, frame_file, removed_at',
        'ORDER BY item_id, pos',
        user,
      )
      // Only what came back: a save deleted for good leaves its marker behind, and
      // a row naming it broke the foreign keys and failed the whole restore.
      copy(
        'shown',
        'week, pos, item_id, because_id, shown_at, opened_at, hidden',
        'WHERE item_id IN (SELECT id FROM main.items)',
        user,
      )
      db().exec('UPDATE main.shown SET because_id = NULL WHERE because_id NOT IN (SELECT id FROM main.items)')
      copyIndex(userId)
      queueMissing(userId)
      return { items: countItems(userId), spaces, chats }
    })
  } finally {
    db().exec('DETACH DATABASE backup')
  }
}

// The index too, so a library of thousands is not embedded again for nothing:
// whatever still matches is kept when each item is indexed. Passages are
// numbered afresh here, so their vectors are found by place, not by number.
function copyIndex(userId: string): void {
  db()
    .prepare(
      `INSERT INTO main.passages (user_id, item_id, kind, pos, text, page, at, found_id)
         SELECT ?, p.item_id, p.kind, p.pos, p.text, p.page, p.at, m.id FROM backup.passages p
           LEFT JOIN backup.found b ON b.id = p.found_id
           LEFT JOIN main.found m ON m.item_id = b.item_id AND m.pos = b.pos AND m.removed_at IS NULL
         -- A find removed but not yet written out of the words: its passage
         -- would still answer a search for it, with no find to point at.
         WHERE p.found_id IS NULL OR m.id IS NOT NULL`,
    )
    .run(userId)
  for (const p of db().prepare('SELECT id, text FROM main.passages WHERE user_id = ?').all(userId))
    indexWords(Number(p.id), userId, String(p.text))
  db()
    .prepare(
      `INSERT INTO main.vectors (user_id, model, passage_id, v) SELECT m.user_id, v.model, m.id, v.v
         FROM backup.vectors v JOIN backup.passages b ON b.id = v.passage_id
         JOIN main.passages m ON m.item_id = b.item_id AND m.pos = b.pos WHERE m.user_id = ?`,
    )
    .run(userId)
  db()
    .prepare('INSERT INTO main.tag_vectors (user_id, model, tag, v) SELECT ?, model, tag, v FROM backup.tag_vectors')
    .run(userId)
}
