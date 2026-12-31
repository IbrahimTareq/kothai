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
h1{margin:0 0 24px}
h1 svg{display:block;height:28px}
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

// The name in the logo's letters: public/wordmark.svg written out, since nobody is
// signed in to fetch it (test/server/sign-in-page.test.ts holds the two together).
const NAME = `<h1><svg viewBox="0 0 965 188" role="img" aria-label="Kothai"><path fill="currentColor" transform="matrix(0 1 -1 0 965 0)" d="M185 965L0 965L0 929L114 929L50 821L50 758L105 850L185 758L185 809L124 879L153 929L185 929ZM187 681C187 700 185 716 180 730C176 744 168 755 158 763C147 771 134 775 117 775C101 775 87 771 77 763C67 755 59 744 55 730C50 716 47 700 47 681C47 662 50 646 55 632C59 618 67 607 77 599C87 591 101 587 117 587C134 587 147 591 158 599C168 607 176 618 180 632C185 646 187 662 187 681ZM158 681C158 661 155 646 149 636C143 627 133 622 117 622C102 622 92 627 86 636C80 646 77 661 77 681C77 701 80 716 86 725C92 735 102 740 117 740C133 740 143 735 149 725C155 716 158 701 158 681ZM187 495C187 506 186 516 183 524C180 533 175 539 169 544C162 549 154 551 144 551L79 551L79 589L50 589L50 551L20 551L9 516L50 516L50 449L79 449L79 516L121 516C131 516 139 515 144 513C150 512 153 509 155 504C157 500 158 493 158 484C158 480 158 476 158 473C158 470 158 466 157 462C157 459 157 454 156 449L184 449C185 455 186 463 187 470C187 478 187 486 187 495ZM185 436L0 436L0 400L75 400C67 390 60 378 55 364C50 350 47 335 47 318C47 308 48 299 50 291C52 282 56 275 61 268C65 261 72 256 80 252C88 248 99 246 111 246L185 247L185 282L124 282C114 282 106 283 99 286C92 289 86 293 83 300C79 306 78 315 78 327C78 337 79 346 82 356C85 366 89 375 94 382C98 390 103 396 109 400L185 400ZM187 172C187 193 184 208 177 219C171 230 159 235 144 235C135 235 128 233 122 229C116 224 111 218 107 211C104 203 101 194 99 184C98 175 97 164 97 153C97 141 98 129 100 118C102 106 105 96 108 86C101 86 95 88 91 92C87 96 84 101 82 107C80 113 78 120 78 126C77 132 77 138 77 142C77 151 77 161 79 173C80 184 83 197 87 211L62 224C57 210 54 196 51 183C49 169 47 155 47 141C47 122 50 105 54 92C58 79 66 68 76 61C86 54 99 51 116 51L185 51L185 86L168 86C174 98 178 112 182 126C186 140 187 155 187 172ZM161 162C161 155 160 147 158 138C157 129 155 120 152 111C150 102 147 94 144 86L132 86C129 94 127 103 125 113C123 124 122 136 122 150C122 165 124 177 127 186C130 195 136 200 143 200C149 200 153 198 155 195C158 192 159 188 160 182C160 177 161 170 161 162ZM34 35L0 35L0 0L34 0ZM185 35L50 35L50 0L185 0Z"/></svg></h1>`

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
  ${NAME}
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
  ${NAME}
  <div id="connect" hidden>
    <p>Connect this phone to your Kothai instance.</p>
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
