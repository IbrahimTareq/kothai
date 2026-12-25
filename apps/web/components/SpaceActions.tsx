// What you do to a space as a whole, in the "…" menu on its header's identity
// row: start a space inside it, describe it, rename it, move it under another,
// or delete it. Its own module because Space.tsx sits at its line budget.
import { useRef, useState } from 'react'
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
  onDescribe: () => void
  onAuto: (auto: boolean) => void
  onNewSub: () => void
  onMove: (parentId: string | null) => void
  onDelete: () => void
}

export function SpaceActions({
  space,
  spaces,
  onRename,
  onDescribe,
  onAuto,
  onNewSub,
  onMove,
  onDelete,
}: SpaceActionsProps) {
  const [armed, setArmed] = useState(false)
  const [moving, setMoving] = useState(false) // the menu is showing where the space can go
  // What to open once the menu has gone: each puts a field on the page, which the
  // focus handed back to the trigger would blur, and a blurred empty field closes.
  const next = useRef<(() => void) | null>(null)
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
    { key: 'new', label: 'New space inside', onSelect: () => (next.current = onNewSub) },
    // Once there is one, a click on it edits it.
    ...(space.description
      ? []
      : [{ key: 'describe', label: 'Add a description', onSelect: () => (next.current = onDescribe) }]),
    { key: 'rename', label: 'Rename', onSelect: onRename },
    ...(moves.length
      ? [{ key: 'move', label: 'Move to…', trailing: '›', keepOpen: true, onSelect: () => setMoving(true) }]
      : []),
    // What the sort goes by is the name and the description.
    { key: 'auto', label: 'Kothai adds to this', checked: space.auto, onSelect: () => onAuto(!space.auto) },
    // Arms before it fires: one pick from a menu should not lose a space.
    { key: 'delete', label: 'Delete', onSelect: () => setArmed(true) },
  ]
  return (
    // One menu rather than an icon each: four icons beside the name left a
    // long one about 79px on a phone.
    <Menu
      title={moving ? 'Move to' : undefined}
      empty="No other spaces"
      onOpenChange={open => !open && setMoving(false)}
      onClosed={() => {
        next.current?.()
        next.current = null
      }}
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
  )
}
