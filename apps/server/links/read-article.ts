// A saved page's article, read in a child process the server can kill.
//
// The converter cannot be made safe in-process. linkedom's parseHTML is
// quadratic in unclosed tags and runs before any guard: 1 MB of <b> held the
// server for 30–39 s. One <font> with 24,000 attributes (200 KB) cost 28.7 s
// inside Readability, as linkedom rebuilds `attributes` on each access. And a
// page under every cap in readable.ts still costs ~5 s of synchronous
// Readability. Any of these froze the whole server on one saved link.
import { fileURLToPath } from 'node:url'
import { type ChildFailed, runChild } from '../lib/child.ts'
import { type Article, MAX_MARKDOWN, MAX_PICTURES } from './article.ts'

const ARTICLE_LIMITS = { deadlineMs: 15_000, rssMb: 256, heapMb: 192 }

// The answer crosses a process boundary from code reading untrusted input:
// anything not shaped like one, or past the limits toArticle keeps, is no
// article. A picture's src is fetched later, so only http(s) passes.
function answer(m: unknown): Article | null | 'broken' {
  if (typeof m !== 'object' || m === null || !('article' in m)) return 'broken'
  const { article } = m
  if (article === null) return null
  const { markdown, text, pictures } = article as Record<string, unknown>
  if (typeof markdown !== 'string' || typeof text !== 'string' || !Array.isArray(pictures)) return 'broken'
  if (markdown.length > MAX_MARKDOWN || pictures.length > MAX_PICTURES) return 'broken'
  const shaped = pictures.every(p => typeof p?.src === 'string' && /^https?:/.test(p.src) && typeof p.alt === 'string')
  return shaped ? { markdown, text, pictures: pictures.map(p => ({ src: p.src, alt: p.alt })) } : 'broken'
}

// Null when the page has no article, or reading it was stopped or broke: an
// article is optional, and the page saves without one. `limits` and `child`
// exist for tests only.
export async function readArticle(
  html: string,
  pageUrl: string,
  opts: { limits?: Partial<typeof ARTICLE_LIMITS>; child?: string } = {},
): Promise<Article | null> {
  const got = await runChild(opts.child ?? fileURLToPath(new URL('../lib/article-child.ts', import.meta.url)), {
    input: { html, pageUrl },
    limits: { ...ARTICLE_LIMITS, ...opts.limits },
  }).then(answer, (e: ChildFailed) => e.reason)
  if (typeof got !== 'string') return got
  console.error(`[article] no article for ${new URL(pageUrl).host}: ${got}`)
  return null
}
