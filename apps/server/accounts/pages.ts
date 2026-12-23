// The pages the server writes itself: signing in, creating the account on a new
// install or after an upgrade, a link to set a password, and the one a phone's
// camera opens from the connect code. Served by the server rather than from
// ./dist so the gate needs no exception for hashed Vite assets: these depend on
// nothing but the font. The values are the app's tokens written out
// (test/server/sign-in-page.test.ts holds the colours to them), and the theme is
// chosen by the app's own rule (App.tsx): dark until told otherwise.
export type Door = 'sign-in' | 'setup' | 'upgrade' | 'reset' | 'phone'

const HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kothai</title>
<style>
@font-face{font-family:"Geist";font-style:normal;font-weight:300 700;font-display:swap;src:url("/vendor/fonts/Geist-latin.woff2") format("woff2")}
@font-face{font-family:"Geist Mono";font-style:normal;font-weight:300 700;font-display:swap;src:url("/vendor/fonts/GeistMono-latin.woff2") format("woff2")}
:root{color-scheme:dark;--bg:#000;--ink:#fff;--ink-mute:rgba(255,255,255,.60);--line-field:rgba(255,255,255,.38);--accent:#fff;--on-accent:#000;--danger:#f87171}
:root[data-theme="light"]{color-scheme:light;--bg:#f6f5f1;--ink:#111;--ink-mute:rgba(17,17,17,.66);--line-field:rgba(17,17,17,.48);--accent:#111;--on-accent:#fff;--danger:#b42318}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);
  font-family:"Geist",ui-sans-serif,system-ui,-apple-system,sans-serif;font-size:14px;
  line-height:1.5;-webkit-font-smoothing:antialiased}
form,main{width:100%;max-width:360px}
h1{margin:0 0 8px;font-size:32px;font-weight:400;letter-spacing:-.02em;line-height:1.2}
p{margin:0 0 28px;color:var(--ink-mute);font-size:16px}
label{display:block;margin-bottom:6px;font-size:13px;color:var(--ink-mute)}
input{width:100%;height:48px;padding:0 20px;border:1px solid var(--line-field);border-radius:999px;background:none;
  color:var(--ink);font:inherit;font-size:16px}
input:focus{outline:none;border-color:var(--ink)}
button,.go{width:100%;height:48px;margin-top:12px;padding:0 24px;border:0;border-radius:999px;background:var(--accent);
  color:var(--on-accent);font:inherit;font-weight:500;cursor:pointer}
.go{display:grid;place-items:center;text-decoration:none}
button:focus-visible,a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
button:disabled{opacity:.5;cursor:default}
.err{min-height:20px;margin-top:12px;font-size:13px;color:var(--danger)}
code{font-family:"Geist Mono",ui-monospace,monospace;font-size:13px}
form>div:not(.err):not([hidden]){margin-bottom:16px}
.hint{margin:-8px 0 16px;font-size:13px}
.get{margin:24px 0 0;font-size:13px;text-align:center}
.get a{color:var(--ink)}
</style>
<script>
try { if (localStorage.getItem('kothai-theme') === 'light') document.documentElement.dataset.theme = 'light' } catch {}
</script>
</head>
`

const field = (name: string, label: string, attrs: string) =>
  `<div id="${name}-field"><label for="${name}">${label}</label>
  <input id="${name}" name="${name}" ${attrs} aria-describedby="err" required></div>`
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

// Not a form(): it posts nothing. The code is after `#` and goes only into the
// app's own link, so no server or proxy logs it. A link and no redirect: the app
// opens when tapped. Anyone can write what follows `#`, hence the pattern. The
// state with no link is the markup's own, so a browser without script still says
// what to do. noreferrer, or getkothai.com would learn a private install's address.
// It reloads on a new hash: a tab already here kept the old code's link.
const phone = `<main>
  <h1>Kothai</h1>
  <div id="connect" hidden>
    <p>Connect this phone to your Kothai.</p>
    <a class="go" id="open">Open in Kothai</a>
  </div>
  <div id="scan">
    <p>To connect a phone, open Settings → Phone &amp; keys on your computer and scan the code there.</p>
  </div>
  <p class="get">Don’t have the app? <a href="https://getkothai.com/docs/running-it/phone" rel="noreferrer">Get it</a></p>
</main>
<script>
addEventListener('hashchange', () => location.reload())
const code = location.hash.slice(1)
if (/^[\\w-]{20,100}$/.test(code) && matchMedia('(pointer: coarse)').matches) {
  document.getElementById('open').href =
    'kothai://phone?server=' + encodeURIComponent(location.origin) + '&code=' + encodeURIComponent(code)
  document.getElementById('connect').hidden = false
  document.getElementById('scan').hidden = true
}
</script>`

const oldPassword = field('password', 'Password', 'type="password" autocomplete="current-password"')

const BODY: Record<Door, string> = {
  phone,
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
