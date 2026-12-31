// Which Kothai this browser saves to: made once on the connect page, read by every save.
import { API_VERSION, ApiRequestError, createClient } from '@kothai/api'
import { chrome } from './browser.ts'

export interface Connection {
  origin: string
  token: string
  keyName: string // as Settings lists it, to say which key to remove
}

const HOLD = 'connection'
// Without the port: a pattern with one is refused by Firefox.
const access = (origin: string) => {
  const { protocol, hostname } = new URL(origin)
  return { origins: [`${protocol}//${hostname}/*`] }
}

export const connection = async () => (await chrome.storage.local.get(HOLD))[HOLD] as Connection | undefined
export const mayReach = (origin: string) => chrome.permissions.contains(access(origin))

export async function disconnect(): Promise<void> {
  const was = await connection()
  await chrome.storage.local.remove(HOLD)
  if (was) await chrome.permissions.remove(access(was.origin))
}

// '' when connected. `signIn` when Kothai is there and nobody is signed in to it.
export async function connect(origin: string, keyName: string): Promise<{ problem: string; signIn?: boolean }> {
  const { host } = new URL(origin)
  // First, before anything is awaited: a browser shows its question only in
  // direct answer to a click.
  if (!(await chrome.permissions.request(access(origin))))
    return { problem: `Your browser needs your permission to reach ${host}.` }
  // With the browser's own Kothai sign-in, so no password is typed here. Only an
  // extension allowed to reach the address may do this; a website's request
  // would carry no cookie.
  const client = createClient({
    baseUrl: origin,
    fetch: (url, init) => fetch(url, { ...init, credentials: 'include', signal: AbortSignal.timeout(15_000) }),
  })
  try {
    const info = await client.info()
    // Any other server may answer 200 with JSON of its own.
    if (typeof info?.apiVersion !== 'number' || !Array.isArray(info.signIn)) return { problem: notKothai(host) }
    if (info.minClientVersion > API_VERSION) return { problem: 'Update this extension, then connect again.' }
    // Save only: a key that leaks from a browser can add junk, never read.
    const { token } = await client.createKey({ name: keyName, scope: 'save' })
    const was = await connection()
    await chrome.storage.local.set({ [HOLD]: { origin, token, keyName } satisfies Connection })
    if (was && new URL(was.origin).hostname !== new URL(origin).hostname)
      await chrome.permissions.remove(access(was.origin))
    return { problem: '' }
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e
    if (e.status === 401) return { problem: `Sign in to Kothai at ${host}, then connect again.`, signIn: true }
    // A page came back where Kothai's JSON should be. A 5xx is a proxy whose Kothai is down.
    if (e.code === 'network' && e.status >= 200 && e.status < 500) return { problem: notKothai(host) }
    if (e.code === 'network') return { problem: `Can’t reach ${host}. Check the address, and that Kothai is running.` }
    return { problem: e.message }
  }
}

const notKothai = (host: string) => `${host} isn’t a Kothai address.`
