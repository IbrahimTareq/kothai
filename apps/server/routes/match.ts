// Finds the route for a request in router.ts's table. Paths are fixed words and
// `:names`, nothing else, which is all this API uses.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Who } from '../accounts/index.ts'

// A request answered with nobody signed in: only the ways in.
interface OpenCall {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  params: Record<string, string>
}
// Every other request, with who made it.
export interface Call extends OpenCall {
  who: Who
  userId: string
}
// `only`: refused to someone the owner invited, by the gate in router.ts.
export type Route = [method: string, path: string, run: (c: Call) => unknown, only?: 'owner']
export type OpenRoute = [method: string, path: string, run: (c: OpenCall) => unknown, only?: undefined]

function paramsOf(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/')
  const have = path.split('/')
  if (want.length !== have.length) return null
  const params: Record<string, string> = {}
  for (const [i, part] of want.entries()) {
    if (!part.startsWith(':')) {
      if (part !== have[i]) return null
    } else if (have[i]) params[part.slice(1)] = decodeURIComponent(have[i])
    else return null
  }
  return params
}

// 'method': the path is there, but not for this method. The fewest names wins,
// so /backups/now is never the backup called "now".
export function match<R extends Route | OpenRoute>(
  routes: R[],
  method: string,
  path: string,
): { run: R[2]; only: R[3]; params: Record<string, string> } | 'method' | null {
  try {
    const hits = routes.flatMap(r => {
      const params = paramsOf(r[1], path)
      return params ? [{ m: r[0], run: r[2] as R[2], only: r[3] as R[3], params }] : []
    })
    const [best] = hits
      .filter(h => h.m === method)
      .sort((a, b) => Object.keys(a.params).length - Object.keys(b.params).length)
    return best ?? (hits.length ? 'method' : null)
  } catch {
    // decodeURIComponent throws on a broken escape (%E0%A4%A), which the router
    // used to answer with a 500.
    return null
  }
}
