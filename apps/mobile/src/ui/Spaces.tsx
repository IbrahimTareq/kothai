import type { Space } from '@kothai/api'
import { router } from 'expo-router'
import { useIsFocused } from 'expo-router/react-navigation'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { StyleSheet, type TextInput, useWindowDimensions, View } from 'react-native'
import { useSpaceActions, useSpaces } from '../lib/data'
import { haptics } from '../lib/haptics'
import { childrenOf, spaceLabel, spacePath } from '../lib/spaces'
import { PAGE, useColors } from '../theme'
import { BottomSheet } from './BottomSheet'
import { Button, Field, Row } from './controls'
import { Icon } from './Icon'
import { Grown, Pocket, PocketSkeleton } from './Pocket'
import { Text } from './Text'

const GAP = 14
// Once for each time the app is opened: at every visit to the tab it would be a wait.
let peeked = false

// Undefined while they load. `from`: where the small pockets of a sort were.
export function SpaceTiles({ spaces, from }: { spaces: Space[] | undefined; from: Map<string, DOMRect> }) {
  const { width: screen } = useWindowDimensions()
  const width = Math.floor((screen - 2 * PAGE - GAP) / 2)
  const focused = useIsFocused()
  const loaded = !!spaces
  const [peeking, setPeeking] = useState(!peeked)
  useEffect(() => {
    if (!peeking || !focused || !loaded) return
    const id = setTimeout(() => {
      peeked = true
      setPeeking(false)
    }, 1500)
    return () => clearTimeout(id)
  }, [peeking, focused, loaded])
  const peek = peeking ? (focused ? 'rise' : 'in') : 'out'
  return (
    <View style={styles.tiles}>
      {spaces
        ? spaces.map((s, i) => (
            <Grown key={s.id} from={from.get(s.name)}>
              <Pocket
                name={s.name}
                count={s.count}
                cards={s.covers}
                width={width}
                peek={peek}
                peekAfter={Math.min(i, 8) * 70}
                onPress={() => router.push({ pathname: '/space/[id]', params: { id: s.id } })}
              />
            </Grown>
          ))
        : Array.from({ length: 6 }, (_, i) => <PocketSkeleton key={i} width={width} />)}
    </View>
  )
}

export function NewSpace({
  open,
  parentId,
  onClose,
  onMade,
}: {
  open: boolean
  parentId?: string
  onClose: () => void
  onMade?: (space: Space) => void
}) {
  const [name, setName] = useState('')
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  const { create } = useSpaceActions()
  const make = () => {
    if (!name.trim() || create.isPending) return
    create.mutate(
      { name: name.trim(), ...(parentId ? { parentId } : {}) },
      {
        onSuccess: ({ space }) => {
          haptics.success()
          setName('')
          onClose()
          onMade?.(space)
        },
      },
    )
  }
  return (
    <BottomSheet visible={open} onClose={onClose} onShown={() => field.current?.focus()}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 16 }}>
        New space
      </Text>
      <Field
        value={name}
        onChangeText={setName}
        placeholder="Name"
        accessibilityLabel="Name"
        ref={field}
        returnKeyType="done"
        onSubmitEditing={make}
      />
      <Button label="Create" disabled={!name.trim()} busy={create.isPending} onPress={make} style={{ marginTop: 12 }} />
    </BottomSheet>
  )
}

// Each parent, then what is inside it.
function nested(spaces: Space[], parent?: string): Space[] {
  return childrenOf(spaces, parent).flatMap(s => [s, ...nested(spaces, s.id)])
}

// The one space several saves go to: picked once, and done.
export function SpaceFor({
  items,
  open,
  onClose,
  onPick,
  onNew,
}: {
  items: string[]
  open: boolean
  onClose: () => void
  onPick: (space: Space) => void
  onNew: () => void
}) {
  const c = useColors()
  const spaces = useSpaces().data ?? []
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={520}
      header={
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 8 }}>
          Add to space
        </Text>
      }
    >
      <Row first label="New space" trailing={<Icon name="add" size={18} color={c.mute} />} onPress={onNew} />
      {nested(spaces).map(s => {
        const inside = items.filter(id => s.itemIds.includes(id)).length
        const all = inside === items.length
        return (
          <View key={s.id} style={{ paddingLeft: (spacePath(spaces, s.id).length - 1) * 20 }}>
            <Row
              label={s.name}
              detail={all ? 'Already in it' : inside ? `${inside} of ${items.length} already in it` : undefined}
              trailing={all ? <Icon name="check" size={18} color={c.ink} /> : null}
              onPress={all ? undefined : () => onPick(s)}
            />
          </View>
        )
      })}
    </BottomSheet>
  )
}

// Which spaces an item is in, to change.
export function SpacePicker({ item, open, onClose }: { item: string; open: boolean; onClose: () => void }) {
  const c = useColors()
  const spaces = useSpaces().data ?? []
  const { membership } = useSpaceActions()
  const ordered = nested(spaces)
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={520}
      header={
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 8 }}>
          Spaces
        </Text>
      }
    >
      {ordered.length ? null : <Text tone="mute">No spaces yet. Make one in the Spaces tab.</Text>}
      {ordered.map((s, i) => {
        const on = s.itemIds.includes(item)
        return (
          <View key={s.id} style={{ paddingLeft: (spacePath(spaces, s.id).length - 1) * 20 }}>
            <Row
              first={i === 0}
              label={s.name}
              detail={s.parentId ? spaceLabel(spaces, s.id) : undefined}
              trailing={on ? <Icon name="check" size={18} color={c.ink} /> : null}
              onPress={() => {
                haptics.select()
                membership.mutate({ space: s.id, item, on: !on })
              }}
            />
          </View>
        )
      })}
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: PAGE, columnGap: GAP, rowGap: 22 },
})
