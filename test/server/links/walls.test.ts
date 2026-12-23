// isWall: a page that stands between the reader and what was saved.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWall } from '../../../apps/server/links/walls.ts'

const PROSE = 'Sourdough fermentation depends on wild yeast and lactic acid bacteria working together. '.repeat(4)
const page = (body: string, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`

test('challenge pages, login walls and cookie walls are walls; a real article is not', () => {
  const walls = [
    { title: 'Just a moment...', html: page(''), text: '' },
    { title: 'Attention Required! | Cloudflare', html: page(''), text: '' },
    { title: 'ACCESS DENIED', html: page(''), text: '' },
    { title: 'Checking your browser before accessing', html: page(''), text: '' },
    { title: 'Verify you are human', html: page(''), text: '' },
    { title: 'Please enable cookies.', html: page(''), text: '' },
    { title: 'Bread', html: page('<script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script>'), text: '' },
    { title: 'Bread', html: page('<div id="cf-chl-widget"></div>'), text: '' },
    { title: 'Bread', html: page('<script>window._cf_chl_opt = {}</script>'), text: '' },
    { title: 'Bread', html: page('<script src="/_Incapsula_Resource?x=1"></script>'), text: '' },
    {
      title: 'Bread',
      html: page('<script src="https://ct.captcha-delivery.com/c.js" data-cfasync></script>'),
      text: '',
    },
    { title: 'Bread', html: page('<div id="px-captcha"></div>'), text: '' },
    {
      title: 'Sign in',
      html: page('<form action="/login"><input name=u><INPUT TYPE=PASSWORD name=p></form>'),
      text: '',
    },
    { title: 'Bread', html: page(`<form method=post><input type="password"></form>`), text: 'Sign in to read.' },
    { title: 'Bread', html: page('<form class="cookie-banner"><button>Accept</button></form>'), text: '' },
    { title: 'Bread', html: page(`<form id='Consent-Form' action=/save>`), text: 'We value your privacy.' },
  ]
  for (const w of walls) assert.equal(isWall(w), true, `${w.title}: ${w.html}`)

  const pages = [
    { title: 'Bread', html: page(`<article><p>${PROSE}</p></article>`), text: PROSE },
    { title: null, html: page(`<article><p>${PROSE}</p></article>`), text: PROSE },
    // A real page under a site's own sign-in box, consent form and bot
    // detection: Cloudflare puts challenge-platform on pages it lets through.
    {
      title: 'Bread',
      html: page(
        `<form class=cookie-consent></form><form><input type=password></form><article><p>${PROSE}</p></article>`,
        '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
      ),
      text: PROSE,
    },
    // No article, but nothing in the way either.
    {
      title: 'Home',
      html: page('<div class="cookie-note">We use cookies.</div><form><input type=search></form>'),
      text: '',
    },
    // No article, under scripts that pass ordinary visitors through: Cloudflare's
    // JavaScript detection and DataDome's tag sit on pages they let by.
    {
      title: 'Shop',
      html: page('Products', '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'),
      text: '',
    },
    { title: 'Shoe', html: page('Buy', '<script src="https://js.datadome.co/tags.js"></script>'), text: '' },
    // A page that describes itself is not a wall around itself.
    {
      title: 'Forum',
      html: page(
        '<form action=/login><input type=password></form><ul><li>Topic</li></ul>',
        '<meta property="og:title" content="Forum">',
      ),
      text: '',
    },
    {
      title: 'Bread',
      html: page('<div id="px-captcha"></div><form class=cookie-consent>', '<META content="Bread" property=OG:TITLE>'),
      text: '',
    },
    { title: 'Access Denied: how DRM failed', html: page(''), text: '' },
    { title: 'Just a moment in time', html: page(''), text: '' },
  ]
  for (const p of pages) assert.equal(isWall(p), false, `${p.title}: ${p.html}`)
})

// The page is a raw string from the open internet, read in the server's own
// process: a regex that backtracks over it would hold the server.
test('a 5 MB page built to be slow is classified as fast as a plain one', () => {
  const MB5 = 5 * 1024 * 1024
  const fill = (s: string) => s.repeat(Math.ceil(MB5 / s.length)).slice(0, MB5)
  const time = (html: string, title = 'x') => {
    const started = performance.now()
    isWall({ title, html, text: '' })
    return performance.now() - started
  }
  // A plain page takes about 4 ms, too little to measure a busy machine by:
  // with several sessions running the suite at once, the hostile pages took
  // 257–329 ms against a 180 ms limit (2026-12-23). The floor keeps the limit
  // at 600 ms; a backtracking regex over 5 MB still takes seconds.
  const plain = Math.max(Math.min(time(fill('a')), time(fill('a'))), 25)
  for (const hostile of [
    fill('<form'),
    `<form>${fill('<meta ')}`,
    `<form><meta ${fill(' og:title')}>`,
    `<form>${fill('<input')}`,
    fill('<form class='),
    `<form ${fill(' class=class=')}>`,
    `<form><input ${fill(' type= type=')}>`,
    `<form>${fill('<input type     ')}`,
  ]) {
    const ms = time(hostile)
    assert.ok(ms < 20 * plain + 100, `${hostile.slice(0, 20)}…: ${Math.round(ms)} ms, plain ${Math.round(plain)} ms`)
  }
  // A <title> runs to whatever length the page gives it, up to the 1 MB read
  // for tags. 64,000 dashes in this shape once took 1.6 s.
  const dashes = '-'.repeat(100_000)
  for (const title of [
    `checking your browser before accessing ${dashes}\nX`,
    `just a moment${' .'.repeat(50_000)}x`,
    `access denied ${dashes}${' '.repeat(100_000)}x`,
  ]) {
    const ms = time('', title)
    assert.ok(ms < 20 * plain + 100, `${title.slice(0, 30)}…: ${Math.round(ms)} ms, plain ${Math.round(plain)} ms`)
  }
})
