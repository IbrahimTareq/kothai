// The words under a headline. Your note says why you kept something, so it
// leads; the gist says what it is, so it sits under it, or leads when there is
// no note. It was `note || summary`, which lost the gist once you wrote one.
import type { ReactElement } from 'react'

export function Lede({ note, gist }: { note: string; gist: string }): ReactElement | null {
  if (note && gist)
    return (
      <>
        <p className="exp-article-lede yours">{note}</p>
        <p className="exp-gist">{gist}</p>
      </>
    )
  if (note) return <p className="exp-article-lede yours">{note}</p>
  return gist ? <p className="exp-article-lede">{gist}</p> : null
}
