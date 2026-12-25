// Cards.tsx — the gallery card around an item. The item's own body, by type, is CardBody.tsx.
import { Fragment } from 'react'
import { Icon } from './icons'
import { isMediaFirst, sourceGlyph } from '../domain/source'
import { byPath, spaceLabel } from '../domain/spaceTree'
import type { Space, UIItem } from '../types'
import { Menu } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'
import { CardInner } from './CardBody'
import { routeToPath } from '../app/router'

export function ItemCard({
  item,
  onDelete,
  onExpand,
  spaces,
  onAddTo,
  onRemoveFrom,
  space,
}: {
  item: UIItem
  onDelete?: (item: UIItem) => void
  onExpand?: (item: UIItem) => void
  spaces?: Space[]
  onAddTo?: (cid: string, itemId: string) => void
  onRemoveFrom?: (cid: string, itemId: string) => void
  /** The space this card is shown in. Its corner action then takes the item
      out of that space; deleting from the archive stays in the expanded view. */
  space?: string
}) {
  // every card opens the expanded view on click (the corner actions stop
  // propagation); the source URL is reached from there, not from the tile
  const openable = !!onExpand
  const brand = sourceGlyph(item)
  // The headline tile draws its own source mark inline, so the floating corner
  // badge would be a second copy of the same glyph. PDFs and notes use its shell.
  const headline = (item.type === 'link' && !isMediaFirst(item)) || ['pdf', 'note', 'audio'].includes(item.type)
  const canCollect = !!(spaces && onAddTo && onRemoveFrom)
  // Inside a space the corner never deletes: trash there read as "take it out
  // of here" and took the item out of everything (test/client/space-card-action).
  const corner = space
    ? onRemoveFrom &&
      spaces?.some(c => c.id === space) && {
        label: 'Remove from space',
        icon: 'close' as const,
        run: () => onRemoveFrom(space, item.id),
      }
    : onDelete && { label: 'Delete', icon: 'trash' as const, run: () => onDelete(item) }
  const overlay = (
    <Fragment>
      {brand && !headline && (
        <span className="card-src" title={brand}>
          <Icon name={brand} size={13} />
        </span>
      )}
      <div className="card-actions">
        {canCollect && (
          <Menu
            title="Add to space"
            empty="No spaces yet"
            trigger={
              <Tooltip label="Add to space">
                <button className="card-act" aria-label="Add to space">
                  <Icon name="plus" size={14} />
                </button>
              </Tooltip>
            }
            items={byPath(spaces!, spaces!).map(c => {
              const on = c.itemIds.includes(item.id)
              return {
                key: c.id,
                label: spaceLabel(spaces!, c.id),
                checked: on,
                trailing: c.tags.length > 0 && (
                  <span title="Smart space">
                    <Icon name="spark" size={11} />
                  </span>
                ),
                onSelect: () => (on ? onRemoveFrom!(c.id, item.id) : onAddTo!(c.id, item.id)),
              }
            })}
          />
        )}
        {corner && (
          <Tooltip label={corner.label}>
            <button className="card-act del" aria-label={corner.label} onClick={corner.run}>
              <Icon name={corner.icon} size={14} />
            </button>
          </Tooltip>
        )}
      </div>
    </Fragment>
  )
  return (
    <article className={`item-card${headline ? ' linktile' : ''}${openable ? ' openable' : ''}`}>
      {/* The card opens through a link stretched under its corner actions, not
          by being a button itself: a button role holding real buttons nests
          controls, which assistive tech flattens, and the card was named by its
          raw URL. A link to the item's own address also opens in a new tab. */}
      {openable && (
        <a
          className="card-open"
          href={routeToPath('all', item.id)}
          onClick={e => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return
            e.preventDefault()
            onExpand!(item)
          }}
        >
          <span className="sr-only">{item.title || item.host || 'Open item'}</span>
        </a>
      )}
      <div className="card-content">
        <CardInner item={item} overlay={overlay} />
      </div>
    </article>
  )
}
