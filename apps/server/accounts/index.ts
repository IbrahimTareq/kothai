// Who is asking, and the ways in: signing in, browser sessions and named keys.
// whoIs is the only reader of the Cookie and Authorization headers in the server,
// so there is one answer to "who is this" and one place to get it wrong.
//
// Claiming the owner's account (giving the unclaimed user an email and a password)
// is how an install is first opened. Everyone after that is invited (invites.ts).
import { createHash, randomInt, timingSafeEqual } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import type { Key, KeyScope } from '@kothai/api'
import { LEGACY_PASSWORD, SETUP_CODE } from '../config.ts'
import { isEmail, normalEmail, tooShort } from './credentials.ts'
import type { Refused } from './credentials.ts'
import * as store from '../core/db/accounts.ts'
import type { Kind, Scope, Session } from '../core/db/accounts.ts'
import { ownerId } from '../core/db/open.ts'
import {
  COOKIE_NAME,
  bearerToken,
  checkPassword,
  createThrottle,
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
  // Whose library is open. Every item, space and setting is looked up by it.
  userId: string
  // Who signed in: the same for the owner, another for someone they invited.
  // Passwords, keys and chats are this one's.
  accountId: string
  scope: Scope
  sessionId: string
  kind: Kind
  // A Set-Cookie header to send: the browser's session was just extended, and
  // its cookie must not expire before the session does.
  renew?: string
}

// A bearer token wins over a cookie: a script sends one on purpose, and a
// browser that happens to hold a cookie never sends a bearer token itself.
//
// pathToken is the secret address's (/mcp/<token>), for claude.ai, which cannot
// send a header. Last, and only for an mcp key: a path lands in browser
// history and gets pasted into chats, so a full key read from one would hand
// over the library to whoever sees the address.
export function whoIs(req: IncomingMessage, now: Date = new Date(), pathToken?: string): Who | null {
  const fromBearer = bearerToken(req.headers.authorization)
  const fromHeader = fromBearer ?? parseCookies(req.headers.cookie)[COOKIE_NAME]
  const token = fromHeader ?? pathToken
  if (!token) return null
  const s = store.sessionByHash(hashToken(token), now.toISOString())
  if (!s || (!fromHeader && s.scope !== 'mcp')) return null
  const who: Who = { userId: s.library, accountId: s.userId, scope: s.scope, sessionId: s.id, kind: s.kind }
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

// A hash nobody's password matches, checked when the email is unknown so that a
// wrong email takes as long as a wrong password: otherwise the time an answer
// takes says which emails have accounts.
const nobody = hashPassword('')

// The user the email and password belong to, or null.
export async function signIn(email: string, password: string): Promise<string | null> {
  const user = store.userByEmail(email)
  if (user) return (await checkPassword(password, user.passwordHash)) ? user.id : null
  await checkPassword(password, await nobody)
  return null
}

// ---- creating the account -----------------------------------------------------

// Nobody has claimed this install: it has no account to sign in to.
export const setupNeeded = (): boolean => !store.isClaimed(ownerId())

// No 0/o, 1/i/l: it is read off a log and typed on hosts where the link does not fit.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
let made: string | null = null

// What to print for whoever opens this install first. Made at each start and
// kept nowhere: a stored one would have to be kept out of every backup. Null when
// KOTHAI_PASSWORD is the way in; that is a password, and stays out of the log.
export function setupCode(): string | null {
  if (SETUP_CODE) return SETUP_CODE
  if (LEGACY_PASSWORD) return null
  made ??= Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  return made
}

const digest = (s: string) => createHash('sha256').update(s).digest()
// Compared as digests so the lengths match and nothing about the secret leaks
// through the time taken.
const same = (a: string, b: string | null) => b !== null && timingSafeEqual(digest(a), digest(b))

// One lock for the whole install, not one per address: a guesser with many
// addresses would never meet theirs. The cost is that a stranger can keep an
// unclaimed install locked; a restart clears it.
const tries = createThrottle({ max: 5 })

// Gives the install its owner's account. With KOTHAI_PASSWORD set, that password is
// also the code, and may stay the password however short it is: the upgrade then
// asks only for an email.
export async function claimInstall(
  { code, email, password }: { code: string; email: string; password: string },
  now: number = Date.now(),
): Promise<{ userId: string } | Refused> {
  const u = ownerId()
  const taken = { code: 'already_set_up', error: 'This Kothai instance has an account already. Sign in instead.' }
  // Before the code is looked at: KOTHAI_PASSWORD may be the account's password
  // now, and an answer that depended on it would be a second way to guess it.
  if (store.isClaimed(u)) return taken
  const lock = tries.check(u, now)
  if (!lock.allowed)
    return {
      code: 'rate_limited',
      error: 'Too many wrong tries. Wait 15 minutes, or restart Kothai.',
      retryAfterSec: lock.retryAfterSec,
    }
  const old = same(code, LEGACY_PASSWORD)
  // Counted before anything is awaited, so guesses sent all at once count too.
  if (!old && !same(code.trim(), setupCode())) {
    tries.fail(u, now)
    return {
      code: 'bad_code',
      error: setupCode()
        ? 'That is not the newest setup link or code. Both are at the end of Kothai’s log.'
        : 'That is not the password in KOTHAI_PASSWORD.',
    }
  }
  const address = normalEmail(email)
  if (!isEmail(address)) return { code: 'invalid_input', error: 'Enter the email you will sign in with.' }
  const short = tooShort(password)
  if (short && !(old && password === code)) return short
  // False when someone else got there during the hashing.
  return store.setPassword(u, await hashPassword(password), address) ? { userId: u } : taken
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

// A one-time link to set a new password, good for an hour: from `cli.ts
// reset-password` or KOTHAI_RESET_PASSWORD. The token is after `#`, so it never
// reaches a server log or a Referer header.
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

// Sets the password a link was made for. The length is checked before the link is
// used up, so a password too short does not cost the person their link; the link
// before the password is hashed, since this route is open and a made-up token
// otherwise cost a 32 MiB scrypt each. Every browser is signed out; keys stay.
export async function setPasswordWithLink(token: string, password: string): Promise<{ userId: string } | Refused> {
  const short = tooShort(password)
  if (short) return short
  // On an install nobody has claimed a link opens nothing: it signs its browser
  // in, which would be a way round the setup code.
  const link = !setupNeeded() && store.takeResetLink(hashToken(token), new Date().toISOString())
  if (!link)
    return { code: 'bad_link', error: 'This link has been used or is more than an hour old. Ask for a new one.' }
  store.setPassword(link.userId, await hashPassword(password))
  store.endBrowserSessions(link.userId)
  return { userId: link.userId }
}
