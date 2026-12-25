// A transcript as it reads: each stretch of speech under the time it was said,
// which is a button that plays it. The words are the stored text's own pieces,
// placed as an article's are (Markdown.tsx), so highlights and citations work
// here unchanged; a time is drawn from the text and not left in it.
import { memo, useMemo } from 'react'
import type { ReactElement } from 'react'
import type { Mark } from '@kothai/api/highlights'
import { parseMarkdown } from '@kothai/api/markdown'
import { paragraphsOf, stamp } from '@kothai/api/transcript'
import { Button } from '../ui/Button'
import { drawWith } from './Markdown'

/** `now`: the second being played, or null. Memoised for the reason Markdown is. */
export const Transcript = memo(function Transcript({
  text,
  marks,
  now,
  onSeek,
}: {
  text: string
  marks: Mark[]
  now: number | null
  onSeek: (seconds: number) => void
}): ReactElement {
  const times = useMemo(() => paragraphsOf(text), [text])
  const blocks = useMemo(() => parseMarkdown(text), [text])
  const current = now === null ? undefined : times.filter(t => t.seconds <= now).pop()
  const draw = drawWith(marks)
  return (
    <div className="ai-lead transcript">
      {blocks.map((b, i) => {
        if (b.kind !== 'p') return null // nothing else is ever written in one
        const [first, ...rest] = b.spans
        const time = first?.kind === 'text' ? times.find(t => t.at === first.at) : undefined
        if (!time || first?.kind !== 'text') return <p key={i}>{draw(b.spans, String(i))}</p>
        const said = stamp(time.seconds)
        // Its words start after the time and the space that follows it.
        const skip = said.length + 1
        const words = { ...first, text: first.text.slice(skip), at: first.at + skip }
        const clock = said.slice(1, -1)
        return (
          <p key={i} className="transcript-p" aria-current={time === current || undefined}>
            <Button
              size="xs"
              tone="ghost"
              className="transcript-time meta"
              aria-label={`Play from ${clock}`}
              onClick={() => onSeek(time.seconds)}
            >
              {clock}
            </Button>
            <span>{draw([words, ...rest], String(i))}</span>
          </p>
        )
      })}
    </div>
  )
})
