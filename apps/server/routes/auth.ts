// The optional password gate: one shared password, a signed session cookie, and
// the login screen. Kothai is single-user, so this exists to make a public URL
// safe to expose — not to model identity.
//
// Off unless KOTHAI_PASSWORD is set. Every LAN and Tailscale install keeps
// working exactly as before an upgrade.
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json, readBody } from '../lib/http.ts'
import { readCaptureTokenHash } from '../data/capture-token.ts'
import {
  COOKIE_NAME,
  bearerMatches,
  clearedCookie,
  createThrottle,
  isSecureRequest,
  issueSession,
  parseCookies,
  passwordMatches,
  sessionCookie,
  verifySession,
} from '../lib/auth.ts'

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// The login screen's only dependency. Font files carry no data, and the
// alternative is a gate that renders in a fallback face on a design-led app.
const PUBLIC_ASSET = /^\/vendor\/fonts\//
// Bounds what an unauthenticated caller can make the server buffer.
const LOGIN_BODY_LIMIT = 4096

const loginThrottle = createThrottle()

interface LoginContext {
  password: string
  secure: boolean
}

// IncomingMessage declares `socket: Socket`, but `encrypted` lives on
// TLSSocket — so a plain IncomingMessage shares no property with
// lib/auth.ts's SecureRequestLike and the isSecureRequest() call below is
// rejected outright as a weak-type mismatch. Spelled here rather than widened
// in lib/auth.ts: the security floor takes no change without a test that
// fails without it, and this one is type-only.
type GateRequest = IncomingMessage & { socket: { encrypted?: boolean } }

// The socket address, deliberately NOT x-forwarded-for: without a
// trusted-proxy list XFF is caller-supplied, so keying on it lets an attacker
// rotate the header and skip the throttle entirely. The cost is that behind a
// reverse proxy every client shares one bucket — for a single-user app that is
// nearly free, and a 15-minute self-healing lockout is the worst case.
const clientKey = (req: IncomingMessage) => req.socket?.remoteAddress || 'unknown'

function hasSession(req: IncomingMessage, password: string): boolean {
  return verifySession(parseCookies(req.headers.cookie)[COOKIE_NAME], password)
}

// A path the SPA would route client-side (no file extension), as opposed to an
// asset request. Serving login HTML in answer to a request for a .js bundle
// surfaces as a syntax error in the console instead of a login form.
const isNavigation = (p: string) => !p.startsWith('/api/') && !path.extname(p)

// Types a browser must preflight before sending cross-origin — neither is
// CORS-safelisted. octet-stream is a restore's backup archive, which is not JSON.
const PREFLIGHTED = ['application/json', 'application/octet-stream']
const isPreflighted = (req: IncomingMessage) => {
  const type = (req.headers['content-type'] || '').toLowerCase()
  return PREFLIGHTED.some(t => type.startsWith(t))
}

function send(res: ServerResponse, code: number, headers: Record<string, string>, body: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
  res.end(JSON.stringify(body))
}

async function handleLogin(req: IncomingMessage, res: ServerResponse, { password, secure }: LoginContext) {
  const key = clientKey(req)
  const gate = loginThrottle.check(key)
  if (!gate.allowed) {
    return send(
      res,
      429,
      { 'Retry-After': String(gate.retryAfterSec) },
      { error: 'Too many attempts. Try again shortly.', code: 'rate_limited' },
    )
  }
  let body: unknown = {}
  try {
    body = await readBody(req, LOGIN_BODY_LIMIT)
  } catch {
    /* an unparseable body is just a failed attempt */
  }
  // readBody hands back `unknown`: this body came from an unauthenticated
  // caller, so it is not obliged to be an object at all. Reading the field off
  // a non-object yields undefined here exactly as it did untyped.
  const supplied = typeof body === 'object' && body !== null && 'password' in body ? body.password : undefined
  if (!passwordMatches(supplied ?? '', password)) {
    loginThrottle.fail(key)
    return json(res, 401, { error: 'Incorrect password.', code: 'bad_password' })
  }
  loginThrottle.succeed(key)
  send(res, 200, { 'Set-Cookie': sessionCookie(issueSession(password), { secure }) }, { ok: true })
}

// Returns true when it has answered the request and the router must stop.
//
// Order matters: the content-type check runs before anything else so it also
// covers signing in, and signing in and out are handled whatever the session state
// is (logging in while already holding a session is not an error).
export async function authGate(
  req: GateRequest,
  res: ServerResponse,
  pathname: string,
  { password }: { password: string },
): Promise<boolean> {
  const secure = isSecureRequest(req)

  // `?? ''` only satisfies the type: IncomingMessage.method is optional
  // because the type is shared with client-side responses, and neither
  // undefined nor '' is in MUTATIONS, so the test answers exactly as before.
  if (MUTATIONS.has(req.method ?? '') && !isPreflighted(req)) {
    // CSRF. SameSite=Lax on the cookie blocks the cross-SITE case, but "site"
    // ignores the port — a page on http://localhost:3000 is same-site with a
    // Kothai on :5173 and its cookie would ride along. application/json is not
    // a CORS-safelisted content type, so requiring it forces a preflight that
    // the router answers with 405, and an HTML form cannot produce it at all.
    // The same holds for application/octet-stream, the one other type allowed.
    json(res, 415, {
      error: 'Requests that change data must be sent as application/json.',
      code: 'content_type_required',
    })
    return true
  }
  if (req.method === 'POST' && pathname === '/api/v1/sessions') {
    await handleLogin(req, res, { password, secure })
    return true
  }
  if (req.method === 'DELETE' && pathname === '/api/v1/sessions/current') {
    send(res, 200, { 'Set-Cookie': clearedCookie({ secure }) }, { ok: true })
    return true
  }

  if (hasSession(req, password)) return false
  // The capture token opens these two routes and no others. A token pasted into
  // a Shortcut or a script can leak, and a leak should cost junk links in the
  // library, not the library itself — so it cannot read, export, wipe, or
  // reach /api/v1/capture-token to mint its own replacement. Two because the same
  // save exists twice: /api/save for Shortcuts and scripts already in the wild,
  // /api/v1/save for the share extension. A fixed pair, not an allowlist: a list
  // is what goes stale when a route is added, and nothing else under /api/v1
  // may join it. No throttle either: 256 random bits cannot be guessed, and a
  // throttle keyed on the shared proxy address would only let a stranger lock
  // the owner out.
  if (
    req.method === 'POST' &&
    (pathname === '/api/save' || pathname === '/api/v1/save') &&
    bearerMatches(req.headers.authorization, readCaptureTokenHash())
  )
    return false
  if (req.method === 'GET' && PUBLIC_ASSET.test(pathname)) return false
  if (req.method === 'GET' && isNavigation(pathname)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(LOGIN_PAGE)
    return true
  }
  json(res, 401, { error: 'Sign in to continue.', code: 'auth_required' })
  return true
}

// Served from here rather than from ./dist so the gate needs no exception for
// hashed Vite assets — this page depends on nothing but the font.
const LOGIN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kothai</title>
<style>
@font-face{font-family:"Geist";font-style:normal;font-weight:300 700;font-display:swap;src:url("/vendor/fonts/Geist-latin.woff2") format("woff2")}
:root{color-scheme:dark light;--bg:#0a0a0a;--ink:#fff;--dim:rgba(255,255,255,.6);--line:rgba(255,255,255,.14);--panel:rgba(255,255,255,.03)}
@media (prefers-color-scheme:light){:root{--bg:#fff;--ink:#0a0a0a;--dim:rgba(10,10,10,.6);--line:rgba(10,10,10,.14);--panel:rgba(10,10,10,.03)}}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);
  font-family:"Geist",ui-sans-serif,system-ui,-apple-system,sans-serif;font-size:15px;
  letter-spacing:-.02em;line-height:1.5;-webkit-font-smoothing:antialiased}
form{width:100%;max-width:320px}
h1{margin:0 0 4px;font-size:28px;font-weight:500;letter-spacing:-.03em}
p{margin:0 0 24px;color:var(--dim);font-size:14px}
label{display:block;margin-bottom:8px;font-size:10px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
input{width:100%;padding:11px 13px;border:1px solid var(--line);border-radius:9px;background:var(--panel);
  color:var(--ink);font:inherit;letter-spacing:normal}
input:focus{outline:none;border-color:var(--ink)}
button{width:100%;margin-top:12px;padding:11px;border:0;border-radius:9px;background:var(--ink);color:var(--bg);
  font:inherit;font-weight:500;letter-spacing:-.02em;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
.err{min-height:20px;margin-top:12px;font-size:13px;color:#ef4444}
</style>
</head>
<body>
<form id="f">
  <h1>Kothai</h1>
  <p>This archive is password protected.</p>
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
  <button type="submit">Unlock</button>
  <div class="err" id="err" role="alert"></div>
</form>
<script>
const f = document.getElementById('f'), err = document.getElementById('err')
f.addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = f.querySelector('button')
  btn.disabled = true
  err.textContent = ''
  try {
    const r = await fetch('/api/v1/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: f.password.value }),
    })
    if (r.ok) { location.replace(location.pathname + location.search) ; return }
    const d = await r.json().catch(() => ({}))
    err.textContent = d.error || 'Sign in failed.'
  } catch {
    err.textContent = 'Could not reach the server.'
  }
  btn.disabled = false
  f.password.select()
})
</script>
</body>
</html>`
