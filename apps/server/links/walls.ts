// Whether a fetched page is a wall — a bot challenge, a sign-in or a cookie
// form — standing where the saved page should be. A wall's title, description
// and picture are the wall's, and written onto a card they replace what the
// card already knew with "Just a moment...".
//
// Runs in the server process on the raw page, up to 5 MB of a stranger's
// choosing, so it never parses: lowercasing, indexOf and regexes that cannot
// backtrack over the page. Parsing is what froze the server (read-article.ts).
import { MIN_ARTICLE } from './article.ts'

const WALL_TITLE =
  /^\s*(?:just a moment|attention required|checking your browser|access denied|verify you are human|please enable cookies)/i
const CHALLENGE = ['cf-chl-', 'challenge-platform', '_incapsula_resource', 'datadome', 'px-captcha']

// The opening tag of each <name …> in `html` (lowercased), up to its `>`. The
// next search starts past that `>`, so no part of the page is read twice.
function* openingTags(html: string, name: string): Generator<string> {
  for (let at = html.indexOf(`<${name}`); at !== -1; ) {
    const end = html.indexOf('>', at)
    if (end === -1) return
    yield html.slice(at, end)
    at = html.indexOf(`<${name}`, end)
  }
}

// `text` is the page's article text, empty when it has none. A page with an
// article is no wall whatever else it carries: Cloudflare puts
// challenge-platform on pages it lets through, and plenty of articles sit
// under a sign-in box or a cookie form.
export function isWall({ title, html, text }: { title: string | null; html: string; text: string }): boolean {
  if (title && WALL_TITLE.test(title)) return true
  if (text.trim().length >= MIN_ARTICLE) return false
  const page = html.toLowerCase()
  if (CHALLENGE.some(marker => page.includes(marker))) return true
  if (!page.includes('<form')) return false
  // Any mention in the form's own tag, not only its id or class: close enough,
  // and an action="/cookie-consent" is the same form.
  for (const tag of openingTags(page, 'form')) if (tag.includes('consent') || tag.includes('cookie')) return true
  for (const tag of openingTags(page, 'input')) if (/\stype\s*=\s*["']?password\b/.test(tag)) return true
  return false
}
