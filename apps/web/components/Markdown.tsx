// Markdown.tsx — util/markdown.ts's blocks as React elements, for a note and a
// saved article. Nothing here writes HTML: an article is a stranger's page, so
// every word reaches the DOM as a text node, a link only with an http(s) href
// and a picture only from this server's own files (the parser drops the rest).
//
// Every word the parse can place is drawn in a piece carrying `data-at`, its
// offset in the stored text, which is how a selection becomes a highlight and
// a citation finds its place (util/selection.ts); a highlight's words are a
// <mark> instead of a <span>.
import { Fragment, memo, useMemo } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { CITED, cut, type Mark } from '@kothai/api/highlights'
import { parseMarkdown, type Block, type Inline, type List } from '@kothai/api/markdown'

type Spans = (spans: Inline[], key: string) => ReactNode[]

// One array, so a note or an article with no highlights keeps the memo below.
const NO_MARKS: Mark[] = []

// Memoised on its text and marks: the expanded view re-renders on every
// keystroke in its sidebar and every pointermove of a swipe, and a
// 500,000-character article took 8–19 ms to parse and ~2,500 blocks to draw
// each time.
export const Markdown = memo(function Markdown({ text, marks = NO_MARKS }: { text: string; marks?: Mark[] }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return <div className="ai-lead">{renderBlocks(blocks, drawWith(marks), '', marks)}</div>
})

/** The blocks, their words drawn by `spans` — Ask passes its citation linkifier.
 * `marks` cut a code block's text; one inside a quote has no offset, so a quote
 * needs none passed down. */
export function renderBlocks(blocks: Block[], spans: Spans, key = '', marks = NO_MARKS): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}${i}`
    switch (b.kind) {
      case 'pre':
        return (
          <pre key={k} className="ai-pre">
            <code>{b.at === undefined ? b.text : pieces(b.text, b.at, marks)}</code>
          </pre>
        )
      case 'h': {
        // The stage's own title is the h1, so the text's headings sit under it.
        const H = `h${Math.min(b.level + 1, 6)}` as 'h2'
        return (
          <H key={k} className="ai-h">
            {spans(b.spans, k)}
          </H>
        )
      }
      case 'ul':
      case 'ol':
        return list(b, spans, k)
      case 'img':
        return <img key={k} className="ai-img" src={b.src} alt={b.alt} loading="lazy" />
      case 'quote':
        return (
          <blockquote key={k} className="ai-quote">
            {renderBlocks(b.blocks, spans, `${k}.`)}
          </blockquote>
        )
      default:
        return <p key={k}>{spans(b.spans, k)}</p>
    }
  })
}

function list(b: List, draw: Spans, k: string): ReactElement {
  const items = b.items.map((it, j) => (
    <li key={j}>
      {draw(it.spans, `${k}.${j}`)}
      {it.sub && list(it.sub, draw, `${k}.${j}.`)}
    </li>
  ))
  return b.kind === 'ol' ? (
    <ol key={k} className="ai-list" start={b.start}>
      {items}
    </ol>
  ) : (
    <ul key={k} className="ai-list">
      {items}
    </ul>
  )
}

/** The words of a span cut at the highlights over them, each piece placed:
 * the saved article's and a PDF's text alike. The passage a citation opened is
 * marked too, but is not the reader's: not `.hl`, so a click on it offers no
 * Remove (HighlightPill.tsx). */
export function pieces(text: string, at: number, marks: Mark[]): ReactNode[] {
  return cut(text, at, marks).map(p =>
    p.mark === CITED ? (
      <mark key={p.at} className="cite-mark" data-at={p.at}>
        {p.text}
      </mark>
    ) : p.mark ? (
      <mark key={p.at} className="hl" data-id={p.mark} data-at={p.at}>
        {p.text}
      </mark>
    ) : (
      <span key={p.at} data-at={p.at}>
        {p.text}
      </span>
    ),
  )
}

/** The words of a block, marked and placed: an article's, and a transcript's. */
export function drawWith(marks: Mark[]): Spans {
  const draw: Spans = (list, key) =>
    list.map((s, i) => {
      const k = `${key}:${i}`
      if (s.kind === 'br') return <br key={k} />
      if (s.kind === 'code')
        return (
          <code key={k} className="ai-code">
            {pieces(s.text, s.at, marks)}
          </code>
        )
      if (s.kind === 'strong') return <strong key={k}>{draw(s.spans, k)}</strong>
      if (s.kind === 'em') return <em key={k}>{draw(s.spans, k)}</em>
      if (s.kind === 'link')
        return (
          <a key={k} href={s.href} target="_blank" rel="noopener noreferrer">
            {s.at === undefined ? s.text : pieces(s.text, s.at, marks)}
          </a>
        )
      return <Fragment key={k}>{pieces(s.text, s.at, marks)}</Fragment>
    })
  return draw
}
