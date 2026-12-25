// Where a save is kept, a line of its card, and its way out, over it.
import { router } from 'expo-router'
import { useState } from 'react'
import { useHasPiles, useItemActions, useSpaces } from '../lib/data'
import { spaceLabel } from '../lib/spaces'
import { useColors } from '../theme'
import { useConfirm } from './Confirm'
import { IconButton } from './controls'
import { Fold } from './Fold'
import { SpacePicker } from './Spaces'

export function InSpaces({ id }: { id: string }) {
  const spaces = useSpaces().data ?? []
  const [open, setOpen] = useState(false)
  const inside = spaces.filter(s => s.itemIds.includes(id)).map(s => spaceLabel(spaces, s.id))
  return (
    <>
      <Fold title="Spaces" detail={inside.join(', ') || 'Add'} onPress={() => setOpen(true)} />
      <SpacePicker item={id} open={open} onClose={() => setOpen(false)} />
    </>
  )
}

export function Delete({ id, loaded }: { id: string; loaded: boolean }) {
  const c = useColors()
  const confirm = useConfirm()
  const { remove } = useItemActions(id)
  // The trash came to the server with the piles; before that a delete is for good.
  // Asked once it has answered: it is asked only once a connection (data.ts).
  const trash = useHasPiles(loaded)
  return (
    <IconButton
      icon="trash"
      size={18}
      color={c.mute}
      label="Delete"
      onPress={() =>
        confirm({
          title: 'Delete this?',
          body: `It goes from your library on every device. ${trash ? 'You can restore it in Settings for 30 days.' : 'This cannot be undone.'}`,
          confirm: 'Delete',
          onConfirm: () => remove.mutate(undefined, { onSuccess: () => router.back() }),
        })
      }
    />
  )
}
