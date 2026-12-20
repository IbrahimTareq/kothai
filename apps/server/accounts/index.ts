// Who is asking, and the ways in: signing in, browser sessions and named keys.
// whoIs is the only reader of the Cookie and Authorization headers in the server,
// so there is one answer to "who is this" and one place to get it wrong.
//
// Phase 1 has one account. Claiming it (giving the unclaimed user an email and a
// password) is how an install is first opened.
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import type { Key, KeyScope } from '@kothai/api'
import * as store from '../core/db/accounts.ts'
import type { Kind, Scope, Session } from '../core/db/accounts.ts'
import { ownerId } from '../core/db/open.ts'
import {
  COOKIE_NAME,
  bearerToken,
  checkPassword,
  hashPassword,
  hashToken,
  isSecureRequest,
  newToken,
  parseCookies,
  sessionCookie,
} from '../lib/auth.ts'

const HOUR = 60 * 60 * 1000
const YEAR = 365 * 24 * HOUR

export interface Who {
  userId: string
  scope: Scope
  sessionId: string
  kind: Kind
  // A Set-Cookie header to send: the browser's session was just extended, and
  // its cookie must not expire before the session does.
  renew?: string
}

// A bearer token wins over a cookie: a script sends one on purpose, and a
// browser that happens to hold a cookie never sends a bearer token itself.
export function whoIs(req: IncomingMessage, now: Date = new Date()): Who | null {
  const fromBearer = bearerToken(req.headers.authorization)
  const token = fromBearer ?? parseCookies(req.headers.cookie)[COOKIE_NAME]
  if (!token) return null
  const s = store.sessionByHash(hashToken(token), now.toISOString())
  if (!s) return null
  const who: Who = { userId: s.userId, scope: s.scope, sessionId: s.id, kind: s.kind }
  // At most hourly: GET /changes polls every few seconds, and a write on each
  // would queue behind every job for the one SQLite writer.
  if (!s.lastUsedAt || now.getTime() - Date.parse(s.lastUsedAt) >= HOUR) {
    const browser = s.kind === 'browser'
    store.touchSession(s.id, now.toISOString(), browser ? new Date(now.getTime() + YEAR).toISOString() : null)
    // Only for a cookie that came as one; a browser token sent as a bearer
    // (nothing does that) has no cookie to renew.
    if (browser && !fromBearer) who.renew = sessionCookie(token, { secure: isSecureRequest(req) })
  }
  return who
}

export function startSession(userId: string, now: Date = new Date()): string {
  const token = newToken()
  store.addSession(userId, {
    kind: 'browser',
    scope: 'full',
    name: '',
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + YEAR).toISOString(),
    now: now.toISOString(),
  })
  return token
}

export const toKey = (s: Session): Key => ({
  id: s.id,
  name: s.name,
  scope: s.scope,
  createdAt: s.createdAt,
  lastUsedAt: s.lastUsedAt,
})

// The token is returned this once; only its hash is kept.
export function createKey(userId: string, name: string, scope: KeyScope): { key: Key; token: string } {
  const token = newToken()
  const now = new Date().toISOString()
  const id = store.addSession(userId, { kind: 'key', scope, name, tokenHash: hashToken(token), expiresAt: null, now })
  const key = store.keys(userId).find(k => k.id === id)
  if (!key) throw new Error('the key just made is gone')
  return { key: toKey(key), token }
}

export const normalEmail = (email: string): string => email.trim().toLowerCase()
const isEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

const digest = (s: string) => createHash('sha256').update(s).digest()
// A hash nobody's password matches, checked when the email is unknown so that a
// wrong email takes as long as a wrong password: otherwise the time an answer
// takes says which emails have accounts.
const nobody = hashPassword('')

// The user the email and password belong to, or null. On an install that has
// not been claimed and still sets KOTHAI_PASSWORD, that password with any email
// claims the account, keeping the password: the upgrade asks only for an email.
export async function signIn(email: string, password: string, legacy: string | null): Promise<string | null> {
  const user = store.userByEmail(email)
  if (user) return (await checkPassword(password, user.passwordHash)) ? user.id : null
  const u = ownerId()
  // Compared as digests so the lengths match and nothing about the old password
  // leaks through the time taken.
  if (legacy && !store.isClaimed(u) && isEmail(email) && timingSafeEqual(digest(password), digest(legacy)))
    return store.setPassword(u, await hashPassword(password), email) ? u : null
  await checkPassword(password, await nobody)
  return null
}

const SHA256_HEX = /^[0-9a-f]{64}$/

// Before accounts, one capture token's hash lived in data/capture-token.json.
// It becomes a save-only key with the same hash, so a Shortcut holding the
// token keeps working; the file goes once the key is written.
export function moveCaptureToken(userId: string, dataDir: string): void {
  const file = path.join(dataDir, 'capture-token.json')
  let hash: unknown
  try {
    hash = JSON.parse(readFileSync(file, 'utf8')).hash
  } catch {
    return // none, or unreadable: there was no working token to keep
  }
  if (typeof hash === 'string' && SHA256_HEX.test(hash))
    store.addSession(userId, {
      kind: 'key',
      scope: 'save',
      name: 'Capture token',
      tokenHash: hash,
      expiresAt: null,
      now: new Date().toISOString(),
    })
  unlinkSync(file)
}

// A one-time link to set a password, good for an hour: from `cli.ts
// reset-password`, from KOTHAI_RESET_PASSWORD, and at every start while nobody
// has claimed the install. The token is after `#`, so it never reaches a
// server log or a Referer header.
export function resetLink(userId: string, base: string, now: Date = new Date()): string {
  const token = newToken()
  store.addSession(userId, {
    kind: 'reset',
    scope: 'full',
    name: '',
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + HOUR).toISOString(),
    now: now.toISOString(),
  })
  return `${base.replace(/\/+$/, '')}/reset#${token}`
}

const MIN_PASSWORD = 8

// Sets the password a link was made for, and on an unclaimed install the email
// too: the same link claims it. The fields are checked before the link is used
// up, so a password too short does not cost the person their link; the link
// before the password is hashed, since this route is open and a made-up token
// otherwise cost a 32 MiB scrypt each. Every browser is signed out; keys stay.
export async function setPasswordWithLink(
  token: string,
  password: string,
  email: string | undefined,
): Promise<{ userId: string } | { error: string; code: string }> {
  const claiming = !store.isClaimed(ownerId())
  const address = email === undefined ? undefined : normalEmail(email)
  if (claiming && !(address && isEmail(address)))
    return { code: 'invalid_input', error: 'Enter the email you will sign in with.' }
  if (!claiming && address !== undefined)
    return { code: 'invalid_input', error: 'This Kothai has an account already; its email stays as it is.' }
  if (password.length < MIN_PASSWORD)
    return { code: 'invalid_input', error: `Choose a password of at least ${MIN_PASSWORD} characters.` }
  const link = store.takeResetLink(hashToken(token), new Date().toISOString())
  if (!link)
    return { code: 'bad_link', error: 'This link has been used or is more than an hour old. Ask for a new one.' }
  if (!store.setPassword(link.userId, await hashPassword(password), claiming ? address : undefined))
    return { code: 'bad_link', error: 'This link is for an account that has changed. Ask for a new one.' }
  store.endBrowserSessions(link.userId)
  return { userId: link.userId }
}
