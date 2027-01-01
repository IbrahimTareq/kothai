// Who shares a library with its owner, and the invitations to it. A member is a
// user of their own, with their own password, keys and chats; everything saved
// is the owner's rows, whoever saved it.
import type { Invite, Member } from '@kothai/api'
import { randomUUID } from 'node:crypto'
import { db, transaction } from './open.ts'

// The owner first, then as they joined.
export const members = (library: string): Member[] =>
  db()
    .prepare(
      `SELECT id, email, library IS NULL AS owner, created_at FROM users WHERE id = ?1 OR library = ?1
         ORDER BY owner DESC, created_at, id`,
    )
    .all(library)
    .map(r => ({ id: String(r.id), email: String(r.email), owner: r.owner === 1, joinedAt: String(r.created_at) }))

// Their chats go with them, being nobody else's; what they saved stays. Answers
// the names of the pictures those chats held, for removeUnused, or null when
// there is no such member: the owner is not one.
export const removeMember = (library: string, id: string): string[] | null =>
  transaction(() => {
    if (!db().prepare('SELECT 1 FROM users WHERE id = ? AND library = ?').get(id, library)) return null
    const pictures = db()
      .prepare('SELECT name FROM files WHERE user_id = ?')
      .all(id)
      .map(r => String(r.name))
    db().prepare('DELETE FROM chats WHERE user_id = ?').run(id)
    db().prepare('DELETE FROM users WHERE id = ?').run(id)
    return pictures
  })

export function addInvite(library: string, i: { tokenHash: string; now: string; expiresAt: string }): Invite {
  const id = randomUUID()
  db()
    .prepare('INSERT INTO invites (id, library, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, library, i.tokenHash, i.now, i.expiresAt)
  return { id, createdAt: i.now, expiresAt: i.expiresAt }
}

export const invites = (library: string, now: string): Invite[] =>
  db()
    .prepare('SELECT * FROM invites WHERE library = ? AND expires_at > ? ORDER BY created_at, id')
    .all(library, now)
    .map(r => ({ id: String(r.id), createdAt: String(r.created_at), expiresAt: String(r.expires_at) }))

export const cancelInvite = (library: string, id: string): boolean =>
  db().prepare('DELETE FROM invites WHERE library = ? AND id = ?').run(library, id).changes === 1

const LIVE = 'FROM invites WHERE token_hash = ? AND expires_at > ?'
export const isInvite = (tokenHash: string, now: string): boolean =>
  db().prepare(`SELECT 1 ${LIVE}`).get(tokenHash, now) !== undefined

// The invitation used up and the account made, both or neither: a taken email
// must not cost the person their link, nor one link let two people in.
export function join(
  tokenHash: string,
  who: { email: string; passwordHash: string; now: string },
): { userId: string } | 'gone' | 'email_taken' {
  return transaction(() => {
    if (db().prepare('SELECT 1 FROM users WHERE email = ?').get(who.email)) return 'email_taken'
    const invite = db().prepare(`DELETE ${LIVE} RETURNING library`).get(tokenHash, who.now)
    if (!invite) return 'gone'
    const userId = randomUUID()
    db()
      .prepare('INSERT INTO users (id, email, password_hash, created_at, library) VALUES (?, ?, ?, ?, ?)')
      .run(userId, who.email, who.passwordHash, who.now, invite.library)
    return { userId }
  })
}
