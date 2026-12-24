export interface ConnectCode {
  server: string
  code: string
}

// Matched as text, not with `new URL`, whose React Native version has differed
// from the browser's. No `@` can get through: in https://kothai.com@evil.test a
// person reads the first name, and the code goes to the second.
const ORIGIN = /^https?:\/\/(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/i
// The pattern the server's /connect page takes.
const CODE = /^[\w-]{20,100}$/

// What the phone's own camera leads to: the /connect page's link into the app,
// its parts already decoded by the router.
export function readLink({ server = '', code = '' }: { server?: string; code?: string }): ConnectCode | null {
  return ORIGIN.test(server) && CODE.test(code) ? { server, code } : null
}

// What the app's scanner reads: the address in the QR itself.
export function readScan(text: string): ConnectCode | null {
  const found = /^([^#]*)\/connect#(.*)$/.exec(text)
  return found ? readLink({ server: found[1], code: found[2] }) : null
}

// For showing where a link leads, so nothing is left out: `hostOf` (source.ts)
// drops the port and the www., and two servers would read as one.
// http is said too: any web page could otherwise ask to "switch to k.test" from
// k.test, and one tap would send everything over plain http.
export const fullHost = (server: string) => server.replace(/^https:\/\//i, '')

const address = (server: string) => server.replace(/\/+$/, '').toLowerCase()

// Where a link leads. It never connects by itself: any web page can open one,
// and a stranger's server would then receive every save.
export function linkStep(
  at: { server: string } | null,
  link: ConnectCode | null,
): 'bad' | 'library' | 'connect' | 'switch' {
  if (!link) return 'bad'
  if (!at) return 'connect'
  return address(at.server) === address(link.server) ? 'library' : 'switch'
}
