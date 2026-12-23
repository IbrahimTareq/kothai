// The code a signed-in browser shows as a QR for the phone app to swap for a key.
import type { PhoneCode } from '@kothai/api'
import { hashToken, newToken } from '../lib/auth.ts'

const LIFE_MS = 5 * 60_000

// In memory and not SQLite: a code that lives five minutes needs no row, no
// expiry sweep and no new kind of session, and losing it at a restart costs one
// click.
// One per user, so a QR left on an old screen dies when the next is made.
const codes = new Map<string, { hash: string; until: number }>()

export function newPhoneCode(userId: string, now = Date.now()): PhoneCode {
  const code = newToken()
  const until = now + LIFE_MS
  codes.set(userId, { hash: hashToken(code), until })
  return { code, expiresAt: new Date(until).toISOString() }
}

// The user the code was made for, or null. No await between finding it and
// deleting it: that is what makes it single use, and an await there would let two
// phones sending it at once both get a key.
export function takePhoneCode(code: string, now = Date.now()): string | null {
  const hash = hashToken(code)
  for (const [userId, made] of codes) {
    if (made.hash !== hash) continue
    codes.delete(userId)
    return now < made.until ? userId : null
  }
  return null
}
