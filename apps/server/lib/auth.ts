// Primitives for signing in: password hashes, tokens, cookies and the throttle.
// The policy (who is asking, what they may do) lives in accounts/; everything
// here is pure or takes its clock as an argument.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

export const COOKIE_NAME = 'stash_session'
const DEFAULT_TTL_MS = 365 * 24 * 60 * 60 * 1000 // a year, as a browser session

// ---- passwords ----------------------------------------------------------

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, o: object) => Promise<Buffer>
const KEY_LEN = 32
// 2^15 is about 50 ms here: slow for a guesser, not for a person. The
// parameters are stored with each hash, so raising them later still checks
// every password hashed before.
const COST = { log2N: 15, r: 8, p: 1 }
// scrypt needs 128·N·r bytes and refuses at its ceiling, which by default is
// exactly what 2^15 needs. Sized from the stored cost, not fixed: a fixed 64 MiB
// made a hash at 2^16 throw, which would have locked out everyone hashed after
// the cost was raised.
const run = (pw: string, salt: Buffer, log2N: number, r: number, p: number) =>
  scryptAsync(pw, salt, KEY_LEN, { N: 2 ** log2N, r, p, maxmem: 2 * 128 * 2 ** log2N * r })

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await run(password, salt, COST.log2N, COST.r, COST.p)
  return ['scrypt', COST.log2N, COST.r, COST.p, salt.toString('base64url'), hash.toString('base64url')].join('$')
}

// False for anything malformed rather than throwing: an unclaimed account has
// no hash, and a damaged one must not turn a sign-in into a 500. The cost is
// capped so a tampered row cannot ask for gigabytes.
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const m = /^scrypt\$(\d{1,2})\$(\d{1,2})\$(\d{1,2})\$([\w-]+)\$([\w-]+)$/.exec(stored)
  if (!m) return false
  const [log2N, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])]
  // At most 2^17 and r 8: 128 MiB, so a tampered row cannot ask for gigabytes.
  if (log2N < 10 || log2N > 17 || r < 1 || r > 8 || p < 1 || p > 4) return false
  const expected = Buffer.from(m[5], 'base64url')
  if (expected.length !== KEY_LEN) return false
  const actual = await run(password, Buffer.from(m[4], 'base64url'), log2N, r, p)
  return timingSafeEqual(actual, expected)
}

// ---- tokens -------------------------------------------------------------

export const newToken = (): string => randomBytes(32).toString('base64url')

// Only the digest is ever stored, so a copied data/ folder does not hand over
// a working session or key. No salt or slow hash: a token is 32 random bytes,
// not a human-chosen password, so there is no dictionary to slow down.
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

// Takes the raw Authorization header: anything but `Bearer <token>` is no token.
export function bearerToken(header: unknown): string | null {
  return (typeof header === 'string' && /^Bearer\s+(\S+)$/i.exec(header.trim())?.[1]) || null
}

// ---- cookies ------------------------------------------------------------

export function parseCookies(header: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof header !== 'string') return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue // a bare flag is not a cookie
    const name = part.slice(0, eq).trim()
    // Split on the FIRST '=' only: base64 padding puts '=' inside the value.
    if (name) out[name] = part.slice(eq + 1).trim()
  }
  return out
}

function cookie(value: string, { secure, maxAgeSec }: { secure: boolean; maxAgeSec: number }): string {
  // SameSite=Lax is the primary CSRF defence: a cross-site POST carries no
  // cookie at all under it. It is not the only one — see the JSON content-type
  // requirement in the router, which covers same-site-different-port, a case
  // SameSite does not distinguish.
  const bits = [`${COOKIE_NAME}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`]
  // Never unconditional: a Secure cookie is silently dropped over plain HTTP,
  // which would make login fail with no visible error on every LAN install
  // that is not behind TLS.
  if (secure) bits.push('Secure')
  return bits.join('; ')
}

export function sessionCookie(
  token: string,
  { secure = false, maxAgeSec = DEFAULT_TTL_MS / 1000 }: { secure?: boolean; maxAgeSec?: number } = {},
): string {
  return cookie(token, { secure, maxAgeSec })
}

export function clearedCookie({ secure = false }: { secure?: boolean } = {}): string {
  return cookie('', { secure, maxAgeSec: 0 })
}

// Structural rather than http.IncomingMessage: `encrypted` lives on TLSSocket,
// not on the plain Socket the IncomingMessage type declares.
// `remoteAddress` is never read: it is there because a plain Socket has it, so
// an IncomingMessage shares a property with this type and is accepted, where a
// type of optional properties it shares none of is rejected as a mismatch.
interface SecureRequestLike {
  socket?: { encrypted?: boolean; remoteAddress?: string }
  headers?: Record<string, string | string[] | undefined>
}

// Trusting x-forwarded-proto is safe for this one decision: the header is
// spoofable when there is no proxy, but the worst a spoofer achieves is making
// their OWN cookie Secure — a self-inflicted denial, not an escalation.
export function isSecureRequest(req: SecureRequestLike): boolean {
  if (req.socket?.encrypted) return true
  const proto = req.headers?.['x-forwarded-proto']
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https'
}

// ---- login throttle -----------------------------------------------------

// A password on a public URL is exactly the shape brute force likes, and there
// is no rate limiting anywhere else in this server. Sliding window over
// failures per key (an address, or an account), in memory — a restart forgives
// everyone, which is the right trade for a self-hosted app.
const MAX_KEYS = 5000

interface Throttle {
  check(key: string, now?: number): { allowed: boolean; retryAfterSec: number }
  fail(key: string, now?: number): void
  succeed(key: string): void
}

export function createThrottle({
  max = 10,
  windowMs = 15 * 60 * 1000,
}: {
  max?: number
  windowMs?: number
} = {}): Throttle {
  const hits = new Map<string, number[]>()

  const prune = (key: string, now: number) => {
    const kept = (hits.get(key) || []).filter(t => now - t < windowMs)
    if (kept.length) hits.set(key, kept)
    else hits.delete(key)
    return kept
  }

  // Per-key pruning only ever touches keys that come back. Spoofed source
  // addresses would otherwise grow this map without bound, so sweep the whole
  // thing once it gets big rather than tracking eviction per entry.
  const sweep = (now: number) => {
    if (hits.size <= MAX_KEYS) return
    for (const key of [...hits.keys()]) prune(key, now)
  }

  return {
    check(key: string, now = Date.now()) {
      const kept = prune(key, now)
      if (kept.length < max) return { allowed: true, retryAfterSec: 0 }
      return { allowed: false, retryAfterSec: Math.ceil((windowMs - (now - kept[0])) / 1000) }
    },
    fail(key: string, now = Date.now()) {
      const kept = prune(key, now)
      kept.push(now)
      hits.set(key, kept)
      sweep(now)
    },
    succeed(key: string) {
      hits.delete(key)
    },
  }
}
