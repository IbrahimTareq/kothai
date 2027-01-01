// The rules an email and a password are held to, and changing a password while
// signed in. Forgotten ones go through a link (index.ts).
import { endBrowserSessions, setPassword, userById } from '../core/db/accounts.ts'
import { checkPassword, createThrottle, hashPassword } from '../lib/auth.ts'
import type { Who } from './index.ts'

export interface Refused {
  code: string
  error: string
  retryAfterSec?: number
}

const MIN_PASSWORD = 8
export const tooShort = (password: string): Refused | null =>
  password.length < MIN_PASSWORD
    ? { code: 'invalid_input', error: `Choose a password of at least ${MIN_PASSWORD} characters.` }
    : null

export const normalEmail = (email: string): string => email.trim().toLowerCase()
export const isEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

// Not sign-in's lock: a stranger who knows the email can hold that one shut, and
// would keep the person from changing the password they are trying to guess.
const tries = createThrottle()

// Asks for the current one, or a browser left signed in would be enough to take
// the account. Every other browser is signed out, as after a link; keys stay.
export async function changePassword(who: Who, current: string, password: string): Promise<Refused | null> {
  const short = tooShort(password)
  if (short) return short
  const lock = tries.check(who.accountId)
  if (!lock.allowed)
    return {
      code: 'rate_limited',
      error: 'Too many wrong tries. Try again in a few minutes.',
      retryAfterSec: lock.retryAfterSec,
    }
  // Counted before the hashing, so guesses sent all at once count too.
  tries.fail(who.accountId)
  if (!(await checkPassword(current, userById(who.accountId)?.passwordHash ?? '')))
    return { code: 'wrong_password', error: 'That is not your current password.' }
  tries.succeed(who.accountId)
  setPassword(who.accountId, await hashPassword(password))
  endBrowserSessions(who.accountId, who.sessionId)
  return null
}
