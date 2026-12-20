// The pages shown to someone not signed in: signing in, the first sign-in after
// an upgrade, an install nobody has claimed yet, and a link to set a password. Served by the server rather
// than from ./dist so the gate needs no exception for hashed Vite assets: these
// depend on nothing but the font. Piece 6's first run replaces the last two.
export type Door = 'sign-in' | 'upgrade' | 'unclaimed' | 'reset' | 'claim'

const HEAD = `<!doctype html>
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
code{font-family:ui-monospace,monospace;font-size:13px}
</style>
</head>
`

const FORM = (intro: string, button: string) => `<form id="f">
  <h1>Kothai</h1>
  <p>${intro}</p>
  <label for="email">Email</label>
  <input id="email" name="email" type="email" autocomplete="username" autofocus required>
  <label for="password" style="margin-top:16px">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required>
  <button type="submit">${button}</button>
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
      body: JSON.stringify({ email: f.email.value, password: f.password.value }),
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
</script>`

// The token is after `#` in the link, so only this page ever sees it.
const RESET = (claim: boolean) => `<form id="f">
  <h1>Kothai</h1>
  <p>${claim ? 'Choose the email and password you will sign in with.' : 'Choose a new password. Every browser signed in is signed out; keys keep working.'}</p>
  ${claim ? '<label for="email">Email</label>\n  <input id="email" name="email" type="email" autocomplete="username" autofocus required>' : ''}
  <label for="password"${claim ? ' style="margin-top:16px"' : ''}>New password</label>
  <input id="password" name="password" type="password" autocomplete="new-password" minlength="8" required${claim ? '' : ' autofocus'}>
  <button type="submit">${claim ? 'Create account' : 'Set password'}</button>
  <div class="err" id="err" role="alert"></div>
</form>
<script>
const f = document.getElementById('f'), err = document.getElementById('err')
const token = location.hash.slice(1)
if (!token) err.textContent = 'This page needs the whole link, including what follows #.'
f.addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = f.querySelector('button')
  btn.disabled = true
  err.textContent = ''
  try {
    const body = { token, password: f.password.value }
    if (f.email) body.email = f.email.value
    const r = await fetch('/api/v1/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (r.ok) { location.replace('/') ; return }
    const d = await r.json().catch(() => ({}))
    err.textContent = d.error || 'That did not work.'
  } catch {
    err.textContent = 'Could not reach the server.'
  }
  btn.disabled = false
})
</script>`

const BODY: Record<Door, string> = {
  reset: RESET(false),
  claim: RESET(true),
  'sign-in': FORM('Sign in to continue.', 'Sign in'),
  // KOTHAI_PASSWORD is still set and nobody has signed in since the upgrade.
  upgrade: FORM('Kothai now signs in with an email. Choose one, and enter the password you use now.', 'Continue'),
  unclaimed: `<div style="max-width:320px">
  <h1>Kothai</h1>
  <p>This Kothai has no account yet. Open the link printed in its log, or run <code>kothai reset-password</code>
  and open the link it prints.</p>
</div>`,
}

export const signInPage = (door: Door): string => `${HEAD}<body>\n${BODY[door]}\n</body>\n</html>`
