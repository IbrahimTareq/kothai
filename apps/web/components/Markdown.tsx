// Markdown.tsx — util/markdown.ts's blocks as React elements, for a note and a
// saved article. Nothing here writes HTML: an article is a stranger's page, so
// every word reaches the DOM as a text node, a link only with an http(s) href
// and a picture only from this server's own files (the parser drops the rest).
import { Fragment, memo } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { parseMarkdown, type Block, type Inline, type List } from '@kothai/api/markdown'

type Spans = (spans: Inline[], key: string) => ReactNode[]

// Memoised on its text: the expanded view re-renders on every keystroke in
// its sidebar and every pointermove of a swipe, and a 500,000-character
// article took 8–19 ms to parse and ~2,500 blocks to draw each time.
export const Markdown = memo(function Markdown({ text }: { text: string }): ReactElement {
  return <div className="ai-lead">{renderBlocks(parseMarkdown(text), spans)}</div>
})

/** The blocks, their words drawn by `spans` — Ask passes its citation linkifier. */
export function renderBlocks(blocks: Block[], spans: Spans, key = ''): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}${i}`
    switch (b.kind) {
      case 'pre':
        return (
          <pre key={k} className="ai-pre">
            <code>{b.text}</code>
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

function spans(list: Inline[], key: string): ReactNode[] {
  return list.map((s, i) => {
    const k = `${key}:${i}`
    if (s.kind === 'br') return <br key={k} />
    if (s.kind === 'code')
      return (
        <code key={k} className="ai-code">
          {s.text}
        </code>
      )
    if (s.kind === 'strong') return <strong key={k}>{spans(s.spans, k)}</strong>
    if (s.kind === 'em') return <em key={k}>{spans(s.spans, k)}</em>
    if (s.kind === 'link')
      return (
        <a key={k} href={s.href} target="_blank" rel="noopener noreferrer">
          {s.text}
        </a>
      )
    return <Fragment key={k}>{s.text}</Fragment>
  })
}
