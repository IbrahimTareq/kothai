// BringBack.tsx — "Worth another look": up to three old saves above Everything,
// each with the recent one it is like. Picture beside the words rather than
// above them, so the row stays short and the board stays in view.
import type { ReactElement } from 'react'
import { whyNow } from '@kothai/api/bring-back'
import { routeToPath } from '../app/router'
import type { UIPick } from '../data/useBringBack'
import { sourceGlyph } from '../domain/source'
import { useScrollEdges } from '../layout/useScrollEdges'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'
import { SectionHeader } from '../ui/SectionHeader'
import { Icon } from './icons'
import { CAT } from '../domain/categories'

export function BringBack({
  picks,
  onExpand,
  onHide,
}: {
  picks: UIPick[]
  onExpand: (item: UIItem) => void
  onHide: () => void
}): ReactElement | null {
  const { ref, className } = useScrollEdges('x', [picks.length])
  if (!picks.length) return null
  return (
    <section className="bring">
      <div className="bring-h">
        <SectionHeader>Worth another look</SectionHeader>
        <Button size="xs" tone="ghost" onClick={onHide}>
          Hide
        </Button>
      </div>
      <div className={`bring-row${className}`} ref={ref}>
        {picks.map(({ item, because }) => (
          <a
            key={item.id}
            className="bring-tile"
            href={routeToPath('all', item.id)}
            onClick={e => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return
              e.preventDefault()
              onExpand(item)
            }}
          >
            <span className="bring-pic">
              {item.thumb ? (
                <img src={item.thumb} alt="" loading="lazy" />
              ) : (
                <Icon name={sourceGlyph(item) || CAT[item.type].glyph} size={20} />
              )}
            </span>
            <span className="bring-words">
              <span className="bring-title">{item.title || item.host || 'Untitled'}</span>
              <span className="bring-why">
                {whyNow({ item: { createdAt: new Date(item.ts).toISOString() }, because })}
              </span>
            </span>
          </a>
        ))}
      </div>
    </section>
  )
}
