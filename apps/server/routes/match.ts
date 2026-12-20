// Finds the route for a request in router.ts's table. Paths are fixed words and
// `:names`, nothing else, which is all this API uses.
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface Call {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  params: Record<string, string>
}
export type Route = [method: string, path: string, run: (c: Call) => unknown]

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
// so /items/duplicates is never the item called "duplicates".
export function match(
  routes: Route[],
  method: string,
  path: string,
): { run: Route[2]; params: Record<string, string> } | 'method' | null {
  try {
    const hits = routes.flatMap(([m, pattern, run]) => {
      const params = paramsOf(pattern, path)
      return params ? [{ m, run, params }] : []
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
