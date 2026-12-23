// What you do to a space as a whole, on its header's identity row: start a
// space inside it, and from its "…" menu rename it, move it under another, or
// delete it. Its own module because Space.tsx sits at its line budget.
import { useState } from 'react'
import { Icon } from './icons'
import { byPath, moveTargets, spaceLabel } from '../domain/spaceTree'
import type { Space } from '../types'
import { Button } from '../ui/Button'
import { Confirm } from '../ui/Confirm'
import { Menu } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'

interface SpaceActionsProps {
  space: Space
  spaces: Space[]
  onRename: () => void
  onNewSub: () => void
  onMove: (parentId: string | null) => void
  onDelete: () => void
}

export function SpaceActions({ space, spaces, onRename, onNewSub, onMove, onDelete }: SpaceActionsProps) {
  const [armed, setArmed] = useState(false)
  const [moving, setMoving] = useState(false) // the menu is showing where the space can go
  if (armed) {
    // Alone while it asks: beside the other actions, it squeezed a phone's title to 0px.
    return <Confirm inline danger confirmLabel="Delete space" onConfirm={onDelete} onCancel={() => setArmed(false)} />
  }
  const moves = [
    ...(space.parentId ? [{ key: 'top', label: 'Top level', onSelect: () => onMove(null) }] : []),
    ...byPath(moveTargets(spaces, space.id), spaces).map(c => ({
      key: c.id,
      label: spaceLabel(spaces, c.id),
      onSelect: () => onMove(c.id),
    })),
  ]
  const actions = [
    { key: 'rename', label: 'Rename', onSelect: onRename },
    ...(moves.length
      ? [{ key: 'move', label: 'Move to…', trailing: '›', keepOpen: true, onSelect: () => setMoving(true) }]
      : []),
    // Arms before it fires: one pick from a menu should not lose a space.
    { key: 'delete', label: 'Delete', onSelect: () => setArmed(true) },
  ]
  return (
    <>
      <Tooltip label="New space inside this one" side="bottom">
        <Button size="icon" tone="ghost" aria-label="New space inside this one" onClick={onNewSub}>
          <Icon name="plus" size={16} />
        </Button>
      </Tooltip>
      {/* One menu rather than an icon each: four icons beside the name left a
          long one about 79px on a phone. */}
      <Menu
        title={moving ? 'Move to' : undefined}
        empty="No other spaces"
        onOpenChange={open => !open && setMoving(false)}
        trigger={
          <Tooltip label="More" side="bottom">
            <Button size="icon" tone="ghost" aria-label="Space actions">
              <Icon name="more" size={16} />
            </Button>
          </Tooltip>
        }
        items={
          moving
            ? [{ key: 'back', label: '‹ Back', keepOpen: true, onSelect: () => setMoving(false) }, ...moves]
            : actions
        }
      />
    </>
  )
}
