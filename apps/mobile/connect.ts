import { ApiRequestError, createClient } from '@kothai/api'
import { checkServer, type ServerStatus } from './check.ts'

export type Connection = { ok: true; server: string; token: string; keyName: string } | { ok: false; message: string }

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

// Checks the address is a Kothai this app can talk to before sending a
// password to it, then trades email and password for a save key.
export async function connect(
  input: { server: string; email: string; password: string },
  fetch: typeof globalThis.fetch,
): Promise<Connection> {
  const typed = input.server.trim().replace(/\/+$/, '')
  // A bare name is tried as https: iOS refuses plain http to anything that is
  // not a local address, so http would fail for most servers anyway.
  const server = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`
  const status = await checkServer(server, fetch)
  if (status.kind !== 'ok') return { ok: false, message: STATUS[status.kind] }

  // iOS 16+ names every phone "iPhone" without a special entitlement, so the
  // date is what tells two phones apart in Settings → Keys.
  const now = new Date()
  const keyName = `iPhone · ${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`
  // The client keeps only the JSON body; Retry-After is in a header.
  const last = { retryAfter: null as string | null }
  const watched: typeof globalThis.fetch = async (url, init) => {
    const res = await fetch(url, init)
    last.retryAfter = res.headers.get('retry-after')
    return res
  }
  try {
    const { token } = await createClient({ baseUrl: server, fetch: watched }).signInForKey({
      email: input.email,
      password: input.password,
      keyName,
    })
    return { ok: true, server, token, keyName }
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
