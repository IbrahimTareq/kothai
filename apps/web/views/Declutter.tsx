// Declutter.tsx — a pile of old saves of one topic: mark the ones worth keeping
// and let the rest go to the trash. data/useDeclutter.ts holds the pile.
import { useEffect, useRef } from 'react'
import { Icon } from '../components/icons'
import { CardInner } from '../components/CardBody'
import { WindowedBoard } from '../components/Board'
import type { useDeclutter } from '../data/useDeclutter'
import { isMediaFirst, sourceGlyph, sourceLabel } from '../domain/source'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'
import { PageHeader } from '../ui/PageHeader'
import { Tooltip } from '../ui/Tooltip'

const all = (n: number) => (n === 1 ? '1' : `all ${n}`)

function PileCard({
  item,
  kept,
  onToggle,
  onOpen,
}: {
  item: UIItem
  kept: boolean
  onToggle: () => void
  onOpen: () => void
}) {
  const title = item.title || item.host || sourceLabel(item)
  const brand = sourceGlyph(item)
  // As on the board (Cards.tsx): a headline tile draws its own source mark.
  const headline = (item.type === 'link' && !isMediaFirst(item)) || item.type === 'pdf' || item.type === 'note'
  return (
    <div className="pile-card">
      {/* Beside the card's corner button, not round it: a button holding a
          button is flattened by assistive tech. */}
      <Button className="pile-keep" aria-pressed={kept} aria-label={`Keep ${title}`} onClick={onToggle}>
        {kept && (
          <span className="pile-mark">
            <Icon name="check" size={16} stroke={2} />
            Keep
          </span>
        )}
      </Button>
      <article className={`item-card${headline ? ' linktile' : ''}`}>
        <div className="card-content">
          <CardInner
            item={item}
            overlay={
              <>
                {brand && !headline && (
                  <span className="card-src">
                    <Icon name={brand} size={13} />
                  </span>
                )}
                <Tooltip label="Open">
                  <Button size="icon" className="card-act pile-open" aria-label={`Open ${title}`} onClick={onOpen}>
                    <Icon name="expand" size={14} />
                  </Button>
                </Tooltip>
              </>
            }
          />
        </div>
      </article>
    </div>
  )
}

export function DeclutterView({
  pile,
  dealt,
  loading,
  busy,
  error,
  unloaded,
  kept,
  done,
  toggle,
  decide,
  another,
  undo,
  onExpand,
  onAll,
}: ReturnType<typeof useDeclutter> & { onExpand: (item: UIItem) => void; onAll: () => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const anotherRef = useRef<HTMLButtonElement>(null)
  // The button that brought the next pile is at the far end of the last one, or
  // gone with it. "Another topic" is at the top already, and may be pressed again.
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
    if (dealt > 1 && document.activeElement !== anotherRef.current) scroller.current?.focus({ preventScroll: true })
  }, [dealt])

  const name = pile ? (pile.topic ?? 'Odds and ends') : 'Declutter'
  const here = pile?.items.length ?? 0
  const keeping = kept.size
  const letting = here - keeping
  const saves = pile && `${pile.total} old save${pile.total === 1 ? '' : 's'}`

  return (
    <div className="declutter-view">
      <PageHeader
        title={name}
        meta={pile && here > 0 ? (here < pile.total ? `${here} of ${saves}` : saves) : null}
        actions={
          pile && (
            <Button ref={anotherRef} aria-disabled={busy} onClick={another}>
              Another topic
            </Button>
          )
        }
        filters={pile && <p className="pile-ask">Tap the ones worth keeping.</p>}
        display={
          <div className="pile-done" role="status">
            {done && (
              <>
                {/* Keyed by what was decided: the same count twice running
                    changed nothing on the page, so nothing was announced. */}
                <span key={done.letGo[0] ?? done.keep[0]}>
                  {done.letGo.length > 0
                    ? `Let go of ${done.letGo.length}`
                    : done.keep.length > 0
                      ? `Kept ${all(done.keep.length)}`
                      : 'Nothing let go'}
                </span>
                {done.letGo.length + done.keep.length > 0 && (
                  <Button size="xs" aria-disabled={busy} onClick={undo}>
                    Undo
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />

      <div className="gal-scroll" ref={scroller} role="group" aria-label={name} tabIndex={-1}>
        {pile ? (
          <WindowedBoard
            key={dealt}
            items={pile.items}
            view="grid6"
            scroller={scroller}
            whole
            renderItem={it => (
              <PileCard item={it} kept={kept.has(it.id)} onToggle={() => toggle(it.id)} onOpen={() => onExpand(it)} />
            )}
          />
        ) : unloaded ? (
          <div className="empty" role="alert">
            <p>{error}</p>
            <Button onClick={another}>Try again</Button>
          </div>
        ) : (
          !loading && (
            <div className="empty">
              <p>Nothing old left to sort</p>
              <Button onClick={onAll}>Back to Everything</Button>
            </div>
          )
        )}
      </div>

      {(pile || (error && !unloaded)) && (
        <div className="pile-foot">
          {error && !unloaded && (
            <p className="pile-error" role="alert">
              {error}
            </p>
          )}
          {here > 0 && (
            <Button size="lg" aria-disabled={busy} onClick={decide}>
              {keeping === 0
                ? `Let go of ${all(here)}`
                : letting === 0
                  ? `Keep ${all(here)}`
                  : `Keep ${keeping}, let go of ${letting}`}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
