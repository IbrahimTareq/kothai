// A saved PDF's text, a paragraph at a time, marked where each page starts.
// Every piece carries its offset in the stored text (`data-at`), which is how
// a citation or a highlight finds its place here.
import { Fragment, memo } from 'react'
import type { ReactElement } from 'react'
import { cut, pdfParagraphs, type Mark } from '@kothai/api/highlights'

// Memoised for the reason Markdown is: the expanded view re-renders on every
// keystroke in its sidebar, and a PDF's text is as long as an article's.
export const PdfText = memo(function PdfText({ text, marks }: { text: string; marks: Mark[] }): ReactElement {
  const paragraphs = pdfParagraphs(text)
  return (
    <div className="ai-lead">
      {paragraphs.map((p, i) => (
        <Fragment key={p.at}>
          {/* No page on a PDF read before pages were kept: no marker at all,
              rather than a "Page 1" that would be wrong for most of it. */}
          {p.page !== null && p.page !== paragraphs[i - 1]?.page && <div className="meta">Page {p.page}</div>}
          <p>
            {cut(p.text, p.at, marks).map(s => (
              <span key={s.at} data-at={s.at}>
                {s.text}
              </span>
            ))}
          </p>
        </Fragment>
      ))}
    </div>
  )
})
