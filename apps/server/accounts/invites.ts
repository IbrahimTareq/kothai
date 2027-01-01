// Inviting someone into the library: a one-time link the owner sends by hand,
// since Kothai has no way to send email.
import type { NewInvite } from '@kothai/api'
import * as store from '../core/db/members.ts'
import { hashPassword, hashToken, newToken } from '../lib/auth.ts'
import { isEmail, normalEmail, tooShort } from './credentials.ts'
import type { Refused } from './credentials.ts'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

// The token is returned this once; only its hash is kept.
export function createInvite(library: string, now: Date = new Date()): NewInvite {
  const token = newToken()
  const expiresAt = new Date(now.getTime() + WEEK_MS).toISOString()
  return { invite: store.addInvite(library, { tokenHash: hashToken(token), now: now.toISOString(), expiresAt }), token }
}

const gone = {
  code: 'bad_link',
  error: 'This invitation has been used, cancelled, or is more than a week old. Ask for a new one.',
}

export async function acceptInvite(
  { token, email, password }: { token: string; email: string; password: string },
  now: Date = new Date(),
): Promise<{ userId: string } | Refused> {
  const at = now.toISOString()
  const tokenHash = hashToken(token)
  // Before the password is hashed: the route is open, and a made-up token would
  // otherwise cost a 32 MiB scrypt each.
  if (!store.isInvite(tokenHash, at)) return gone
  const address = normalEmail(email)
  if (!isEmail(address)) return { code: 'invalid_input', error: 'Enter the email you will sign in with.' }
  const short = tooShort(password)
  if (short) return short
  const joined = store.join(tokenHash, { email: address, passwordHash: await hashPassword(password), now: at })
  if (joined === 'gone') return gone
  if (joined === 'email_taken') return { code: 'email_taken', error: 'There is an account with that email already.' }
  return joined
}
