// One request through the real router, for tests about what a client sees. A
// string body goes as it is, to send something that is not JSON.
import { createServer } from '../../apps/server/router.ts'
import { listenOnLoopback, record } from './http.ts'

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
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    })
    const text = await res.text()
    const isJson = (res.headers.get('content-type') ?? '').startsWith('application/json')
    return { status: res.status, headers: res.headers, text, body: isJson ? record(JSON.parse(text)) : {} }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
