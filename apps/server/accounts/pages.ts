// The pages shown to someone not signed in: signing in, creating the account on a
// new install or after an upgrade, and a link to set a password. Served by the
// server rather than from ./dist so the gate needs no exception for hashed Vite
// assets: these depend on nothing but the font.
export type Door = 'sign-in' | 'setup' | 'upgrade' | 'reset'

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
form>div:not(.err):not([hidden]){margin-bottom:16px}
.hint{margin:-8px 0 16px;font-size:13px}
</style>
</head>
`

const field = (name: string, label: string, attrs: string) =>
  `<div id="${name}-field"><label for="${name}">${label}</label>
  <input id="${name}" name="${name}" ${attrs} required></div>`
const email = field('email', 'Email', 'type="email" autocomplete="username" autofocus')
const newPassword = (label: string, more = '') =>
  field('password', label, `type="password" autocomplete="new-password" minlength="8"${more}`)

// `body` and `done` are JavaScript for the page: what to send, and where to go
// once it is taken. `more` runs first, or after a refusal in `refused(code)`.
const form = (p: {
  intro: string
  fields: string[]
  button: string
  post: string
  body: string
  done: string
  more?: string
}) => `<form id="f">
  <h1>Kothai</h1>
  <p>${p.intro}</p>
  ${p.fields.join('\n  ')}
  <button type="submit">${p.button}</button>
  <div class="err" id="err" role="alert"></div>
</form>
<script>
const f = document.getElementById('f'), err = document.getElementById('err')
let refused = () => {}
${p.more ?? ''}
f.addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = f.querySelector('button')
  btn.disabled = true
  err.textContent = ''
  try {
    const r = await fetch('/api/v1/${p.post}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(${p.body}),
    })
    if (r.ok) { location.replace(${p.done}) ; return }
    const d = await r.json().catch(() => ({}))
    err.textContent = d.error || 'That did not work.'
    refused(d.code)
  } catch {
    err.textContent = 'Could not reach the server.'
  }
  btn.disabled = false
})
</script>`

const oldPassword = field('password', 'Password', 'type="password" autocomplete="current-password"')

const BODY: Record<Door, string> = {
  'sign-in': form({
    intro: 'Sign in to continue.',
    fields: [email, oldPassword],
    button: 'Sign in',
    post: 'sessions',
    body: '{ email: f.email.value, password: f.password.value }',
    done: 'location.pathname + location.search',
    more: 'refused = () => f.password.select()',
  }),
  // The code comes in the link, after `#`, so it reaches no log. The field shows
  // only without one, or when the link is from before a restart.
  setup: form({
    intro: 'Create your account. You will sign in with this on every device.',
    fields: [
      field('code', 'Setup code', 'autocomplete="off" autocapitalize="none" spellcheck="false"') +
        '<p class="hint" id="code-hint">It is at the end of Kothai’s log: run <code>kothai logs</code>, or look at the log where Kothai is hosted.</p>',
      email,
      newPassword('Password'),
    ],
    button: 'Create account',
    post: 'setup',
    body: '{ code: f.code.value, email: f.email.value, password: f.password.value }',
    done: "'/'",
    more: `const showCode = (on) => { for (const id of ['code-field', 'code-hint']) document.getElementById(id).hidden = !on }
const sent = /^#setup=(.+)$/.exec(location.hash)
if (sent) { try { f.code.value = decodeURIComponent(sent[1]) } catch {} }
showCode(!f.code.value)
if (!f.code.value) f.code.focus()
refused = (code) => { if (code === 'bad_code') { showCode(true); f.code.select() } }`,
  }),
  // KOTHAI_PASSWORD is set, so it is the code, and it stays the password.
  upgrade: form({
    intro: 'Kothai now signs in with an email. Choose one, and enter the password you use now (KOTHAI_PASSWORD).',
    fields: [email, oldPassword],
    button: 'Continue',
    post: 'setup',
    body: '{ code: f.password.value, email: f.email.value, password: f.password.value }',
    done: "'/'",
    more: 'refused = () => f.password.select()',
  }),
  // The token is after `#` in the link, so only this page ever sees it.
  reset: form({
    intro: 'Choose a new password. Every browser signed in is signed out; keys keep working.',
    fields: [newPassword('New password', ' autofocus')],
    button: 'Set password',
    post: 'password',
    body: '{ token, password: f.password.value }',
    done: "'/'",
    more: `const token = location.hash.slice(1)
if (!token) err.textContent = 'This page needs the whole link, including what follows #.'`,
  }),
}

export const signInPage = (door: Door): string => `${HEAD}<body>\n${BODY[door]}\n</body>\n</html>`
