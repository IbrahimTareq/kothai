// Found.tsx — what a save names, on its card: places that open in Google Maps,
// links, recipes that unfold, films, books and products. How each reads is in
// packages/api/src/found.ts, shared with the phone.
import type { ReactElement } from 'react'
import type { Found } from '@kothai/api'
import { aboutFind, findsByKind, findsLine, linkOf, mapsUrl } from '@kothai/api/found'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'
import { Icon } from './icons'

/** A tile's own line, "7 places"; nothing for a save that names none. */
export function FoundLine({ item }: { item: UIItem }): ReactElement | null {
  const line = findsLine(item.found)
  return line ? <div className="card-found">{line}</div> : null
}

export function FoundSection({
  finds,
  onRemove,
}: {
  finds?: Found[]
  onRemove: (find: Found) => void
}): ReactElement[] {
  return findsByKind(finds).map(g => (
    <section className="exp-sec" key={g.kind}>
      <h3 className="exp-sec-h eyebrow">{g.title}</h3>
      <ul className="exp-finds">
        {g.finds.map(f => (
          <li className="exp-find" key={f.id}>
            {f.details.poster && <img className="exp-find-poster" src={f.details.poster} alt="" />}
            {f.kind === 'recipe' ? <Recipe find={f} /> : <Line find={f} />}
            {(f.kind === 'link' || f.kind === 'film') && (
              <a className="exp-find-map" href={linkOf(f).url} target="_blank" rel="noopener noreferrer">
                {linkOf(f).host ?? 'Search'}
                <span className="sr-only"> for {f.name}</span> <Icon name="external" size={11} />
              </a>
            )}
            {f.kind === 'place' && (
              <a className="exp-find-map" href={mapsUrl(f)} target="_blank" rel="noopener noreferrer">
                Maps<span className="sr-only"> for {f.name}</span> <Icon name="external" size={11} />
              </a>
            )}
            <Button
              size="icon"
              tone="ghost"
              className="exp-find-x"
              aria-label={`Remove ${f.name}`}
              onClick={() => onRemove(f)}
            >
              <Icon name="close" size={12} />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  ))
}

function Line({ find }: { find: Found }): ReactElement {
  const about = aboutFind(find)
  return (
    <div className="exp-find-main">
      <div>{find.name}</div>
      {about && <div className="exp-find-about">{about}</div>}
      {find.details.plot && <p className="exp-find-about">{find.details.plot}</p>}
    </div>
  )
}

function Recipe({ find }: { find: Found }): ReactElement {
  const { ingredients = [], steps = [] } = find.details
  return (
    <details className="exp-find-main exp-recipe">
      <summary>
        {find.name} <Icon name="chevron" size={14} />
      </summary>
      {ingredients.length > 0 && (
        <ul>
          {ingredients.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      {steps.length > 0 ? (
        <ol>
          {steps.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ol>
      ) : (
        <p className="exp-find-about">The post doesn’t show the steps.</p>
      )}
    </details>
  )
}
