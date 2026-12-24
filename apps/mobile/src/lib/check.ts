import { API_VERSION, ApiRequestError, createClient } from '@kothai/api'

export type ServerStatus =
  | { kind: 'ok'; apiVersion: number; signIn: string[] }
  | { kind: 'update-server'; detail: string }
  | { kind: 'update-app'; detail: string }
  | { kind: 'unreachable'; detail: string }
  | { kind: 'not-kothai' }
  | { kind: 'needs-https' }

// The oldest server API this app works with: the server's minClientVersion the
// other way round. Raised only when the app cannot do without the newer one.
// Comparing with API_VERSION instead would lock out every self-hoster a release
// behind on the day a store updates the app by itself.
const OLDEST_SERVER = 1

export function versionGap(
  info: { apiVersion: number; minClientVersion: number },
  app = { speaks: API_VERSION, oldestServer: OLDEST_SERVER },
): 'update-app' | 'update-server' | null {
  if (info.minClientVersion > app.speaks) return 'update-app'
  return info.apiVersion < app.oldestServer ? 'update-server' : null
}

// What goes over the library, and where a tap leads. Only a version mismatch:
// a server that is away is normal for a self-hosted one, and saves wait for it.
export function updateLine(status: ServerStatus): { text: string; url: string } | null {
  if (status.kind === 'update-app')
    return { text: 'Update this app', url: 'https://getkothai.com/docs/running-it/phone/' }
  if (status.kind === 'update-server')
    return { text: 'Update Kothai on your server', url: 'https://getkothai.com/docs/running-it/backups/#upgrading' }
  return null
}

// Neither phone's fetch gives up by itself, so an address that never answers
// left the connect screen waiting for good. Not less: a hosted server that
// sleeps needs time to wake. Only for asking what a server is: a swap that is
// slow may have used the code already.
const PATIENCE_MS = 15_000

async function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error('no answer')), PATIENCE_MS)
  })
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

// Follows docs/api.md "Checking compatibility". Resolves for every outcome so
// the screen never sees a rejection: self-hosted servers lag app releases, and
// an old one must read as "update your server", not as a crash (cloud spec,
// point 4).
export async function checkServer(baseUrl: string, fetch: typeof globalThis.fetch): Promise<ServerStatus> {
  try {
    const info = await inTime(createClient({ baseUrl, fetch }).info())
    // The client only casts the JSON. Any other server answering 200 with JSON
    // (another app, a proxy) would otherwise read as "ok" with no fields, and
    // the screen crashed joining an undefined signIn.
    if (
      typeof info?.apiVersion !== 'number' ||
      typeof info.minClientVersion !== 'number' ||
      !Array.isArray(info.signIn) ||
      !info.signIn.every(m => typeof m === 'string')
    )
      return { kind: 'not-kothai' }
    const gap = versionGap(info)
    if (gap === 'update-app')
      return { kind: gap, detail: `server needs app API ${info.minClientVersion}, this app speaks ${API_VERSION}` }
    if (gap === 'update-server')
      return { kind: gap, detail: `server speaks API ${info.apiVersion}, this app needs ${OLDEST_SERVER}` }
    return { kind: 'ok', apiVersion: info.apiVersion, signIn: info.signIn }
  } catch (e) {
    if (!(e instanceof ApiRequestError)) return { kind: 'unreachable', detail: String(e) }
    // iOS blocks plain http to anything but a local address (NSAllowsLocalNetworking
    // in app.json) before a byte is sent: NSURLErrorAppTransportSecurityRequiresSecureConnection,
    // -1022. Read as "unreachable" it would send people to check a server that is fine.
    if (e.status === 0 && /-1022|App Transport Security/.test(e.message)) return { kind: 'needs-https' }
    // A pre-v1 server has no /api/v1/info, and behind a password answers 401.
    if (e.status === 401) return { kind: 'update-server', detail: 'server predates API v1' }
    // Something answered, but not with Kothai's JSON (the client reports that as
    // code `network`): a router's page, a portal, or a website's 404 at this
    // path, which read as "can't reach" though the server was reached. Kothai's
    // own errors always carry a code. A 200 here can also be a pre-v1 Kothai
    // without a password serving its web app; it cannot be told from the others,
    // and 2.0 has shipped, so it is the one left out. A 5xx stays unreachable:
    // a proxy's 502 usually means Kothai behind it is down.
    if (e.code === 'network' && e.status >= 200 && e.status < 500) return { kind: 'not-kothai' }
    return { kind: 'unreachable', detail: e.status ? `${e.status} ${e.code}: ${e.message}` : e.message }
  }
}
