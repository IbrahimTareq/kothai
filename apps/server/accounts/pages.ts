// The pages the server writes itself: signing in, creating the account on a new
// install or after an upgrade, an invitation, a link to set a password, and the one a phone's
// camera opens from the connect code. Served by the server rather than from
// ./dist so the gate needs no exception for hashed Vite assets: these depend on
// nothing but the font. The values are the app's tokens written out
// (test/server/sign-in-page.test.ts holds the colours to them), and the theme is
// chosen by the app's own rule (App.tsx): dark until told otherwise.
export type Door = 'sign-in' | 'setup' | 'upgrade' | 'reset' | 'join' | 'phone'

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
.alt{background:none;color:var(--ink-mute)}
.get{margin:32px 0 12px;font-size:13px;text-align:center}
.stores{display:flex;gap:8px}
.stores a{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;height:44px;border:1px solid var(--line-field);
  border-radius:999px;color:var(--ink);font-size:13px;font-weight:500;text-decoration:none}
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

// The app's own marks (apps/web/components/brands.json), written out as the name is.
const ANDROID =
  'M18.4395 5.5586c-.675 1.1664-1.352 2.3318-2.0274 3.498-.0366-.0155-.0742-.0286-.1113-.043-1.8249-.6957-3.484-.8-4.42-.787-1.8551.0185-3.3544.4643-4.2597.8203-.084-.1494-1.7526-3.021-2.0215-3.4864a1.1451 1.1451 0 0 0-.1406-.1914c-.3312-.364-.9054-.4859-1.379-.203-.475.282-.7136.9361-.3886 1.5019 1.9466 3.3696-.0966-.2158 1.9473 3.3593.0172.031-.4946.2642-1.3926 1.0177C2.8987 12.176.452 14.772 0 18.9902h24c-.119-1.1108-.3686-2.099-.7461-3.0683-.7438-1.9118-1.8435-3.2928-2.7402-4.1836a12.1048 12.1048 0 0 0-2.1309-1.6875c.6594-1.122 1.312-2.2559 1.9649-3.3848.2077-.3615.1886-.7956-.0079-1.1191a1.1001 1.1001 0 0 0-.8515-.5332c-.5225-.0536-.9392.3128-1.0488.5449zm-.0391 8.461c.3944.5926.324 1.3306-.1563 1.6503-.4799.3197-1.188.0985-1.582-.4941-.3944-.5927-.324-1.3307.1563-1.6504.4727-.315 1.1812-.1086 1.582.4941zM7.207 13.5273c.4803.3197.5506 1.0577.1563 1.6504-.394.5926-1.1038.8138-1.584.4941-.48-.3197-.5503-1.0577-.1563-1.6504.4008-.6021 1.1087-.8106 1.584-.4941z'
const APPLE =
  'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701'
// Our own addresses, never a store's: an install keeps the links it shipped with,
// and the website can change where these lead (site/app/[phone]/page.tsx).
const store = (phone: string, label: string, mark: string) =>
  `<a href="https://getkothai.com/${phone}" rel="noreferrer"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${mark}"/></svg>${label}</a>`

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
  <p class="get">Don’t have the app?</p>
  <div class="stores">
    ${store('android', 'Get for Android', ANDROID)}
    ${store('iphone', 'Get for iPhone', APPLE)}
  </div>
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

// The code comes in the link, after `#`, so it reaches no log. Without one the page
// asks for the link: it asked for a "setup code" first, and people took that for a
// step of the setup. Typing it is still there, for a host whose log cannot be
// clicked, and after a link from before a restart.
// It reloads on a new hash: the link opened in this tab changes only that, and a
// browser does not load a page again for it.
const setup = `<main id="link">
  ${NAME}
  <p>To create your account, open your setup link. It is at the end of Kothai’s log.</p>
  <p>Run <code>kothai logs</code>, or look at the log where Kothai is hosted.</p>
  <button type="button" class="alt" id="type">Enter the code instead</button>
</main>
${form({
  intro: 'Create your account. You will sign in with this on every device.',
  fields: [
    field('code', 'Setup code', 'autocomplete="off" autocapitalize="none" spellcheck="false"'),
    email,
    newPassword('Password'),
  ],
  button: 'Create account',
  post: 'setup',
  body: '{ code: f.code.value, email: f.email.value, password: f.password.value }',
  done: "'/'",
  more: `const link = document.getElementById('link'), codeField = document.getElementById('code-field')
addEventListener('hashchange', () => location.reload())
const sent = /^#setup=(.+)$/.exec(location.hash)
if (sent) { try { f.code.value = decodeURIComponent(sent[1]) } catch {} }
const linked = !!f.code.value
link.hidden = codeField.hidden = linked
f.hidden = !linked
document.getElementById('type').addEventListener('click', () => { link.hidden = true; f.hidden = false; f.code.focus() })
refused = (code) => { if (code === 'bad_code') { codeField.hidden = false; f.code.select() } }`,
})}`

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
  setup,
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
  // As the reset page below: only this page sees the token.
  join: form({
    intro: 'You have been invited to a shared Kothai library. Choose the email and password you will sign in with.',
    fields: [email, newPassword('Password')],
    button: 'Join',
    post: 'invites/accept',
    body: '{ token, email: f.email.value, password: f.password.value }',
    done: "'/'",
    more: `const token = location.hash.slice(1)
if (!token) err.textContent = 'This page needs the whole link, including what follows #.'`,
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
