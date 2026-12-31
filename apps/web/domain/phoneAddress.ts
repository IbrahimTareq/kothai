// What "Connect a phone" makes of the address typed into it: the origin that
// goes into the QR code, and where a phone can reach that from. It reads the
// host's spelling only and asks the network nothing.

export type Reach = 'anywhere' | 'wifi' | 'tailscale' | 'needs-https' | 'this-computer'

const IPV4 = /^\d+\.\d+\.\d+\.\d+$/
const PRIVATE = /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./
// 100.64.0.0/10, where Tailscale puts a tailnet's addresses.
const TAILSCALE = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

// Null is a host that says nothing by its name: an open-internet one, or one
// only the person's own network knows.
function hostReach(host: string): Reach | null {
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '0.0.0.0')
    return 'this-computer'
  if (host.endsWith('.local')) return 'wifi'
  if (!IPV4.test(host)) return null
  if (host.startsWith('127.')) return 'this-computer'
  if (PRIVATE.test(host)) return 'wifi'
  return TAILSCALE.test(host) ? 'tailscale' : null
}

function parse(address: string): URL | null {
  try {
    return new URL(address)
  } catch {
    return null
  }
}

// `network` is where other devices find this computer (Status.networkAddress). It
// stands in for an address only this computer can open, and for no other: one that
// works already may be the person's own domain.
export function phoneAddress(typed: string, network?: string | null): { origin: string; reach: Reach } | null {
  const text = typed.trim()
  const schemed = /^[a-z][a-z\d+.-]*:\/\//i.test(text)
  const url = text ? parse(schemed ? text : `http://${text}`) : null
  // A name or password in front of the host would ride into the QR code's
  // address, and is how a link is made to read as one site and open another.
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return null
  const local = hostReach(url.hostname)
  if (local === 'this-computer' && network) return phoneAddress(network)
  // Typed without a scheme: a domain name is served over https, while a machine
  // on the person's own network has no certificate to offer.
  if (!schemed && !local && url.hostname.includes('.') && !IPV4.test(url.hostname)) url.protocol = 'https:'
  return { origin: url.origin, reach: local ?? (url.protocol === 'https:' ? 'anywhere' : 'needs-https') }
}
