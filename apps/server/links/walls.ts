// Whether a fetched page is a wall — a bot challenge, a sign-in or a cookie
// form — standing where the saved page should be. A wall's title, description
// and picture are the wall's, and written onto a card they replace what the
// card already knew with "Just a moment...".
//
// Runs in the server process on the raw page, up to 5 MB of a stranger's
// choosing, so it never parses: lowercasing, indexOf and regexes that cannot
// backtrack over the page. Parsing is what froze the server (read-article.ts).
import { MIN_ARTICLE } from './article.ts'
import { decodeEntities } from './entities.ts'

// The whole title, give or take punctuation and a "| Site" after it: an
// article called "Access Denied: how DRM failed" is no wall. Tested on a
// title cut to TITLE_READ with its spaces collapsed, and no two unbounded runs
// in it can match the same characters: `before accessing .*` then whitespace
// then `.*` took 1.6 s on a 64,000-character title.
const WALL_TITLE =
  /^(?:(?:just a moment|attention required|access denied|verify you are human|please enable cookies)[ .!…]*|checking your browser(?: before accessing\b[^|–—-]*|[ .!…]*))(?:[|–—-].*)?$/i
// A challenge page's title is a few words; a page's <title> can run to the
// whole 1 MB read for tags.
const TITLE_READ = 300
// What only a challenge page carries. Not `challenge-platform` alone, nor
// `datadome`: Cloudflare's JavaScript detection (challenge-platform/scripts/)
// and DataDome's tag (js.datadome.co) sit on pages they let through.
const CHALLENGE = /cf-chl-|_cf_chl_opt|challenge-platform\/h\/|_incapsula_resource|captcha-delivery\.com|px-captcha/i

// Each opening tag <name …> in `html`, any case, up to its `>`, and where that
// `>` is. The next search starts past it, so no part of the page is read twice.
export function* openingTags(html: string, name: string): Generator<{ tag: string; end: number }> {
  const open = new RegExp(`<${name}`, 'gi')
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const end = html.indexOf('>', m.index)
    if (end === -1) return
    yield { tag: html.slice(m.index, end), end }
    open.lastIndex = end
  }
}

// Each tag alone is matched, never the page: a regex over it backtracked, and
// one unclosed <meta repeated held the server ~80 s per 1 MB read, six reads a page.

// <meta property="og:title" content="..."> (handles either attribute order)
export function metaTag(html: string, prop: string): string | null {
  const named = new RegExp(`(?:property|name)=["']${prop}["']`, 'i')
  for (const { tag } of openingTags(html, 'meta')) {
    if (!named.test(tag)) continue
    const c = /content=["']([^"']*)["']/i.exec(tag)
    return c?.[1] ? decodeEntities(c[1]).trim() : null
  }
  return null
}

// `text` is the page's article text, empty when it has none. A page with an
// article is no wall whatever else it carries, and neither is one with its own
// og:title: plenty of pages without an article (a home page, a shop, a forum
// index) carry a sign-in box, a cookie form or a bot check that let them by.
export function isWall({ title, html, text }: { title: string | null; html: string; text: string }): boolean {
  if (title && WALL_TITLE.test(title.slice(0, TITLE_READ).replace(/\s+/g, ' ').trim())) return true
  if (text.trim().length >= MIN_ARTICLE) return false
  for (const { tag } of openingTags(html, 'meta')) if (/og:title/i.test(tag)) return false
  if (CHALLENGE.test(html)) return true
  // Any mention in the form's own tag, not only its id or class: close enough,
  // and an action="/cookie-consent" is the same form.
  let forms = false
  for (const { tag } of openingTags(html, 'form')) {
    if (/consent|cookie/i.test(tag)) return true
    forms = true
  }
  if (!forms) return false
  for (const { tag } of openingTags(html, 'input')) if (/\stype\s*=\s*["']?password\b/i.test(tag)) return true
  return false
}
