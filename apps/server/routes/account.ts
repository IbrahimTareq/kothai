// Creating the account, signing in and out, and named keys. The ways in are
// answered with nobody signed in (router.ts's `open` table); the rest need a session.
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { claimInstall, createKey, setPasswordWithLink, signIn, startSession, toKey } from '../accounts/index.ts'
import type { Who } from '../accounts/index.ts'
import { changePassword, normalEmail } from '../accounts/credentials.ts'
import type { Refused } from '../accounts/credentials.ts'
import { acceptInvite } from '../accounts/invites.ts'
import { newPhoneCode, takePhoneCode } from '../accounts/phone-codes.ts'
import { endSession, keys, userById } from '../core/db/accounts.ts'
import { clearedCookie, createThrottle, isSecureRequest, sessionCookie } from '../lib/auth.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { isBlockedAddress } from '../lib/ssrf.ts'

// Bounds what an unauthenticated caller can make the server buffer.
const SIGN_IN_LIMIT = 4096

// Two locks, either of which refuses. Per address, as before accounts: one
// guesser cannot try forever. Per account: a guesser on many addresses cannot
// either. The cost of the second is that someone who knows your email can make
// your own sign-in wait up to 15 minutes; a restart forgives everyone.
const byAddress = createThrottle()
const byAccount = createThrottle()

function visitorHeader(): string {
  if (process.env.RAILWAY_ENVIRONMENT) return 'x-real-ip'
  if (process.env.RENDER) return 'cf-connecting-ip'
  return 'x-forwarded-for'
}

// Who to count a wrong password against. Behind a proxy every connection comes
// from the proxy, so counting by connection put all visitors under one lock:
// ten wrong guesses by a stranger, at any email, kept the owner out.
//
// Only a connection from a private address can be a proxy's; one from the
// internet says who it is by itself, and its headers are whatever it sent. The
// LAST forwarded address is the one the proxy added (Cloudflare keeps what the
// visitor sent in front of it). Except on Railway, which puts its own edge last,
// a different one each time, so nobody was ever locked there: it names the
// visitor in X-Real-IP, which it always sets itself. Render does the same with a
// private address, and names the visitor in CF-Connecting-IP: Cloudflare, in
// front of it, answers 403 to a request that brings its own. Other proxies pass
// on a forged one of either.
//
// Someone who reaches the port from the private network can still forge any of them,
// and so dodge the lock per address. The lock per account is what stops them.
function visitorAddress(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress
  if (peer && !isBlockedAddress(peer)) return peer
  const named = req.headers[visitorHeader()]
  const last = [named ?? ''].flat().join(',').split(',').at(-1)?.trim() ?? ''
  return isIP(last) ? last : (peer ?? 'unknown')
}

// Never 401 for a wrong current password: the apps take one to mean signed out.
const STATUS: Record<string, number> = {
  bad_code: 403,
  wrong_password: 403,
  already_set_up: 409,
  email_taken: 409,
  bad_link: 410,
  rate_limited: 429,
}
function refuse(res: ServerResponse, { code, error, retryAfterSec }: Refused): void {
  if (retryAfterSec) res.setHeader('Retry-After', String(retryAfterSec))
  fail(res, STATUS[code] ?? 400, code, error)
}

export async function handleSetup(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const done = await claimInstall(await readBodyAs(req, bodies.setup, SIGN_IN_LIMIT))
  if ('error' in done) return refuse(res, done)
  welcome(req, res, done.userId)
}

// Signs this browser in.
function welcome(req: IncomingMessage, res: ServerResponse, userId: string): void {
  res.setHeader('Set-Cookie', sessionCookie(startSession(userId), { secure: isSecureRequest(req) }))
  json(res, 200, { ok: true })
}

export async function handleSignIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // A body that is not an email and a password is just a failed attempt.
  const body = await readBodyAs(req, bodies.signIn, SIGN_IN_LIMIT).catch(() => ({ email: '', password: '' }))
  const email = normalEmail(body.email)
  const address = visitorAddress(req)
  const locked = [byAddress.check(address), byAccount.check(email)].find(k => !k.allowed)
  if (locked) {
    res.setHeader('Retry-After', String(locked.retryAfterSec))
    return fail(res, 429, 'rate_limited', 'Too many attempts. Try again shortly.')
  }
  // Counted as a failure before the ~50 ms of scrypt, and forgiven on success.
  // Counted after it, every guess of a batch sent at once passed the check
  // above: 60 in parallel let the last, right one in.
  byAddress.fail(address)
  byAccount.fail(email)
  const userId = await signIn(email, body.password)
  // One answer for an unknown email and a wrong password alike.
  if (!userId) return fail(res, 401, 'bad_credentials', 'Wrong email or password.')
  byAddress.succeed(address)
  byAccount.succeed(email)
  // The phone app asks for a key, not a cookie: it has no cookie jar it can rely
  // on, and a cookie would leave a browser session on the phone that no screen
  // lists. `save` unless `full` is asked for, so whatever only saves holds a key
  // that adds junk if it leaks and cannot read the library. The app shows the
  // library, so it asks; the password it sends could make a full key anyway.
  if ('keyName' in body && body.keyName) return json(res, 200, createKey(userId, body.keyName, body.scope ?? 'save'))
  welcome(req, res, userId)
}

// The link's page, then the new password, which also signs this browser in.
export async function handleSetPassword(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { token, password } = await readBodyAs(req, bodies.setPassword, SIGN_IN_LIMIT)
  const done = await setPasswordWithLink(token, password)
  if ('error' in done) return refuse(res, done)
  welcome(req, res, done.userId)
}

// An invited person choosing their email and password, which signs them in. Not
// throttled: the token is as long as a key.
export async function handleJoin(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const done = await acceptInvite(await readBodyAs(req, bodies.acceptInvite, SIGN_IN_LIMIT))
  if ('error' in done) return refuse(res, done)
  welcome(req, res, done.userId)
}

export async function handleChangePassword(who: Who, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { current, password } = await readBodyAs(req, bodies.changePassword, SIGN_IN_LIMIT)
  const refused = await changePassword(who, current, password)
  if (refused) return refuse(res, refused)
  json(res, 200, { ok: true })
}

export function handleSignOut(who: Who, req: IncomingMessage, res: ServerResponse): void {
  if (who.kind === 'browser') endSession(who.accountId, who.sessionId, 'browser')
  res.setHeader('Set-Cookie', clearedCookie({ secure: isSecureRequest(req) }))
  json(res, 200, { ok: true })
}

export function handleKeys(userId: string, res: ServerResponse): void {
  json(res, 200, keys(userId).map(toKey))
}

export async function handleCreateKey(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { name, scope } = await readBodyAs(req, bodies.createKey)
  json(res, 200, createKey(userId, name, scope))
}

export function handleRemoveKey(userId: string, res: ServerResponse, id: string): void {
  if (endSession(userId, id, 'key')) json(res, 200, { ok: true })
  else fail(res, 404, 'not_found', 'There is no such key.')
}

export function handleNewPhoneCode(userId: string, res: ServerResponse): void {
  json(res, 200, newPhoneCode(userId))
}

// Answered with nobody signed in. Not throttled: the code is as long as a key, so
// it cannot be guessed, and a shared lock would let a stranger stop every phone
// behind the same proxy from connecting.
export async function handleUsePhoneCode(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { code, keyName } = await readBodyAs(req, bodies.usePhoneCode, SIGN_IN_LIMIT)
  const userId = takePhoneCode(code)
  // Or its maker was removed from the library in the minutes since.
  if (!userId || !userById(userId))
    return fail(res, 410, 'code_expired', 'This code has been used or has expired. Make a new one in Settings.')
  // Full, not save: the app shows the library.
  json(res, 200, createKey(userId, keyName, 'full'))
}
