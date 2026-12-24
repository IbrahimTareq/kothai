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
// is what tells two phones apart in Settings → Keys.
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
  const away = `Can't reach your Kothai at ${fullHost(server)}. Is this phone on the same Wi-Fi or Tailscale?`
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

// Connects this phone by a link, from another server if it was on one. Answers
// what went wrong, or nothing.
export async function moveTo(
  link: ConnectCode,
  fetch: typeof globalThis.fetch,
  phone: 'iPhone' | 'Android phone',
  steps: {
    signIn: (to: Extract<Connection, { ok: true }>) => Promise<void>
    forget: () => Promise<void>
    removeOldKey: () => Promise<unknown>
  },
): Promise<string> {
  // First, so a code that cannot be used costs nothing.
  const got = await connectWithCode(link, fetch, phone)
  if (!got.ok) return got.message
  await steps.signIn(got)
  await steps.forget()
  // Last: a 401 from the old key, arriving while its queries were alive, would
  // sign the phone out of the new server (_layout.tsx). Not waited for: the old
  // address may be a home network this phone has left, and never answer.
  steps.removeOldKey().catch(() => {})
  return ''
}
