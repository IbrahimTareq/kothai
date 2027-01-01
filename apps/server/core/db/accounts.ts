// Users and their sessions. A session is a browser's sign-in, a named key, or a
// password-reset link; each is found by the hash of its token, never the token.
// Times are ISO strings, which compare in order as text.
import { randomUUID } from 'node:crypto'
import { db } from './open.ts'

export type Kind = 'browser' | 'key' | 'reset'
export type Scope = 'save' | 'full' | 'mcp'

export interface Session {
  id: string
  userId: string // whose sign-in it is
  kind: Kind
  scope: Scope
  name: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
}

const toSession = (r: Record<string, unknown>): Session => ({
  id: String(r.id),
  userId: String(r.user_id),
  kind: r.kind as Kind,
  scope: r.scope as Scope,
  name: String(r.name),
  createdAt: String(r.created_at),
  lastUsedAt: r.last_used_at === null ? null : String(r.last_used_at),
  expiresAt: r.expires_at === null ? null : String(r.expires_at),
})

export const isClaimed = (userId: string): boolean =>
  db().prepare('SELECT 1 FROM users WHERE id = ? AND email IS NOT NULL').get(userId) !== undefined

export function userByEmail(email: string): { id: string; passwordHash: string } | null {
  const r = db().prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email)
  return r ? { id: String(r.id), passwordHash: String(r.password_hash ?? '') } : null
}

export function userById(id: string): { email: string; passwordHash: string } | null {
  const r = db().prepare('SELECT email, password_hash FROM users WHERE id = ?').get(id)
  return r ? { email: String(r.email ?? ''), passwordHash: String(r.password_hash ?? '') } : null
}

// With an email, claims the account, and only an unclaimed one: a second claim
// must never take over the account. False when nothing was changed.
export function setPassword(userId: string, passwordHash: string, email?: string): boolean {
  const run = (sql: string, ...args: string[]) =>
    db()
      .prepare(sql)
      .run(...args).changes === 1
  return email === undefined
    ? run('UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, userId)
    : run('UPDATE users SET email = ?, password_hash = ? WHERE id = ? AND email IS NULL', email, passwordHash, userId)
}

export function addSession(
  userId: string,
  s: { kind: Kind; scope: Scope; name: string; tokenHash: string; expiresAt: string | null; now: string },
): string {
  const id = randomUUID()
  db()
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, kind, name, scope, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, userId, s.tokenHash, s.kind, s.name, s.scope, s.now, s.expiresAt)
  return id
}

// Browsers and keys only: a reset link opens one page, never the library.
// `library` is whose library it opens: a member's sign-in opens the owner's.
export function sessionByHash(tokenHash: string, now: string): (Session & { library: string }) | null {
  const r = db()
    .prepare(
      `SELECT s.*, coalesce(u.library, u.id) AS library FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE token_hash = ? AND kind IN ('browser', 'key') AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .get(tokenHash, now)
  return r ? { ...toSession(r), library: String(r.library) } : null
}

export function touchSession(id: string, now: string, expiresAt: string | null): void {
  db().prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?').run(now, expiresAt, id)
}

// Deleted as it is read, so a link works once even if two pages race with it.
export function takeResetLink(tokenHash: string, now: string): { userId: string } | null {
  const r = db()
    .prepare("DELETE FROM sessions WHERE token_hash = ? AND kind = 'reset' AND expires_at > ? RETURNING user_id")
    .get(tokenHash, now)
  return r ? { userId: String(r.user_id) } : null
}

// A browser signing out, or a key removed in Settings. False when there was none.
export const endSession = (userId: string, id: string, kind: Kind): boolean =>
  db().prepare('DELETE FROM sessions WHERE user_id = ? AND id = ? AND kind = ?').run(userId, id, kind).changes === 1

// After a new password: every browser and outstanding link, but not keys, which
// live in Shortcuts and scripts that a forgotten password should not break.
// `but`: the browser the password was changed in, which stays signed in.
export function endBrowserSessions(userId: string, but = ''): void {
  db().prepare("DELETE FROM sessions WHERE user_id = ? AND kind IN ('browser', 'reset') AND id <> ?").run(userId, but)
}

// Every sign-in, invitation and start that prints a link adds a row; an expired
// one opens nothing but would stay forever. Keys have no expiry and are kept.
export function endExpired(now: string): void {
  for (const table of ['sessions', 'invites']) db().prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).run(now)
}

export const keys = (userId: string): Session[] =>
  db()
    .prepare("SELECT * FROM sessions WHERE user_id = ? AND kind = 'key' ORDER BY created_at, id")
    .all(userId)
    .map(toSession)
