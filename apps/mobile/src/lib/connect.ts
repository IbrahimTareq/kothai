import { ApiRequestError, createClient } from '@kothai/api'
import { checkServer, type ServerStatus } from './check.ts'
import { fullHost, type ConnectCode } from './phoneCode.ts'

export type Connection =
  | { ok: true; server: string; token: string; keyName: string; keyId: string }
  | { ok: false; message: string }

const UNREACHABLE = "Can't reach that address. Check it, and that your server is running"

const STATUS: Record<Exclude<ServerStatus['kind'], 'ok'>, string> = {
  unreachable: UNREACHABLE,
  'not-kothai': "That address isn't a Kothai server",
  'update-server': 'Update Kothai on your server',
  'update-app': 'Update this app',
  'needs-https':
    'iOS needs an https address for this server. On Tailscale, running "tailscale serve --bg 5173" on the server gives it one',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// iOS 16+ names every phone "iPhone" without a special entitlement, so the date
// is what tells two phones apart in Settings → Phone & keys.
function newKeyName(phone: 'iPhone' | 'Android phone'): string {
  const now = new Date()
  return `${phone} · ${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`
}

// Checks the address is a Kothai this app can talk to before sending a
// password to it, then trades email and password for a key that reads the library.
export async function connect(
  input: { server: string; email: string; password: string },
  fetch: typeof globalThis.fetch,
  phone: 'iPhone' | 'Android phone',
): Promise<Connection> {
  const typed = input.server.trim().replace(/\/+$/, '')
  // A bare name is tried as https: iOS refuses plain http to anything that is
  // not a local address, so http would fail for most servers anyway.
  const bare = !/^[a-z][a-z\d+.-]*:\/\//i.test(typed)
  const server = bare ? `https://${typed}` : typed
  const status = await checkServer(server, fetch)
  // Never falls back to http by itself: whoever blocks the https try would then
  // be sent the password in the clear.
  if (status.kind === 'unreachable' && bare)
    return { ok: false, message: `${UNREACHABLE}. If it has no https, type http:// in front` }
  if (status.kind !== 'ok') return { ok: false, message: STATUS[status.kind] }

  const keyName = newKeyName(phone)
  // The client keeps only the JSON body; Retry-After is in a header.
  const last = { retryAfter: null as string | null }
  const watched: typeof globalThis.fetch = async (url, init) => {
    const res = await fetch(url, init)
    last.retryAfter = res.headers.get('retry-after')
    return res
  }
  try {
    const { key, token } = await createClient({ baseUrl: server, fetch: watched }).signInForKey({
      email: input.email,
      password: input.password,
      keyName,
      scope: 'full',
    })
    // From before `scope`, a server answers a key that can only save.
    if (key.scope !== 'full') {
      await createClient({ baseUrl: server, token, fetch })
        .removeKey(key.id)
        .catch(() => {})
      return { ok: false, message: STATUS['update-server'] }
    }
    return { ok: true, server, token, keyName, keyId: key.id }
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e
    if (e.status === 0) return { ok: false, message: UNREACHABLE }
    if (e.status === 401) return { ok: false, message: 'Wrong email or password' }
    const minutes = Math.ceil(Number(last.retryAfter) / 60)
    if (e.status === 429 && minutes > 0)
      return { ok: false, message: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}` }
    return { ok: false, message: e.message }
  }
}

// The same, with a code from Settings in place of the email and password.
export async function connectWithCode(
  { server, code }: ConnectCode,
  fetch: typeof globalThis.fetch,
  phone: 'iPhone' | 'Android phone',
): Promise<Connection> {
  // Nobody typed this address, so the message names it, and asks about the
  // network: a self-hosted server is often reachable only from home.
  const away = `Can't reach your Kothai instance at ${fullHost(server)}. Is this phone on the same Wi-Fi or Tailscale?`
  const status = await checkServer(server, fetch)
  if (status.kind !== 'ok') return { ok: false, message: status.kind === 'unreachable' ? away : STATUS[status.kind] }

  const keyName = newKeyName(phone)
  try {
    const { key, token } = await createClient({ baseUrl: server, fetch }).usePhoneCode({ code, keyName })
    return { ok: true, server, token, keyName, keyId: key.id }
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e
    if (e.status === 0) return { ok: false, message: away }
    // The server's own words say Settings, not where in it.
    if (e.status === 410)
      return { ok: false, message: 'This code has expired. Make a new one in Settings → Phone & keys' }
    return { ok: false, message: e.message }
  }
}

type Connected = Omit<Extract<Connection, { ok: true }>, 'ok'>

function removeKey(at: Connected, fetch: typeof globalThis.fetch) {
  // Not waited for: the address may be a home network this phone has left, and
  // never answer. The key can still be removed by hand in Settings there.
  createClient({ baseUrl: at.server, token: at.token, fetch })
    .removeKey(at.keyId)
    .catch(() => {})
}

// The last attempt somebody confirmed, until its screen is left. A slow server
// answers after that, and connected the phone to an address that was cancelled.
let wanted: object | null = null
export function abandon() {
  wanted = null
}

// Every way to connect ends here: typed, scanned or from a link. Answers what
// went wrong, '' when connected, and null when the attempt was left behind.
export async function takeUp(
  swap: () => Promise<Connection>,
  fetch: typeof globalThis.fetch,
  steps: { signIn: (to: Connected) => Promise<Connected | null>; forget: () => Promise<void> },
): Promise<string | null> {
  const mine = {}
  wanted = mine
  const got = await swap().catch(e => ({ ok: false as const, message: said(e) }))
  if (wanted !== mine) {
    if (got.ok) removeKey(got, fetch)
    return null
  }
  if (!got.ok) return got.message
  const { ok: _, ...to } = got
  try {
    // From here it runs to its end, wanted or not: half of it is a phone on one
    // server showing another's library.
    const old = await steps.signIn(to)
    // With no connection to replace too: signed out by a 401, the phone still
    // holds the old library's pictures and PDFs.
    // The key last, so the old library's queries are stopped before it is gone.
    // A change already on its way is not stopped by that: current.ts is what
    // keeps its 401 from signing the phone out.
    await steps.forget().finally(() => old && removeKey(old, fetch))
    return ''
  } catch (e) {
    return said(e)
  }
}

const said = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')
