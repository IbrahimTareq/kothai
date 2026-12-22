// The child half of readArticle (links/read-article.ts): reads one page's
// article, answers once, exits.
//
// No 'disconnect' handler, unlike pdf-child.ts: the parse is synchronous, so
// none could run mid-parse, and once it ends the closed channel fails the
// send, whose callback exits.
import { toArticle } from '../links/article.ts'

process.once('message', (m: { html: string; pageUrl: string }) => {
  process.send?.({ article: toArticle(m.html, m.pageUrl) }, () => process.exit(0))
})
