// One request through the real router, for tests about what a client sees. A
// string or a Buffer body goes as it is, to send something that is not JSON.
//
// Signed in as the library's user, unless the test sends its own `cookie` or
// `authorization` (an empty one is nobody).
import { startSession } from '../../apps/server/accounts/index.ts'
import { COOKIE_NAME } from '../../apps/server/lib/auth.ts'
import { ownerId } from '../../apps/server/core/db/open.ts'
import { createServer } from '../../apps/server/router.ts'
import { listenOnLoopback, record } from './http.ts'

// A cookie header for a new session of the library's user: for tests that make
// their own requests rather than going through call().
export const signedIn = (): { cookie: string } => ({ cookie: `${COOKIE_NAME}=${startSession(ownerId())}` })

// fetch, signed in as the library's user each time it is called. Headers as a
// plain object only, which is all these tests send.
export const fetchSignedIn = (url: string, init: RequestInit = {}): Promise<Response> =>
  fetch(url, { ...init, headers: { ...signedIn(), ...(init.headers as Record<string, string>) } })

export async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Headers; text: string; body: Record<string, unknown> }> {
  const server = createServer()
  const port = await listenOnLoopback(server)
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...('cookie' in headers || 'authorization' in headers ? {} : signedIn()),
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body) }),
    })
    const text = await res.text()
    const isJson = (res.headers.get('content-type') ?? '').startsWith('application/json')
    return { status: res.status, headers: res.headers, text, body: isJson ? record(JSON.parse(text)) : {} }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
