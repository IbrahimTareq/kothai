import type { Space } from '@kothai/api'
import { router } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { Pressable, StyleSheet, type TextInput, View } from 'react-native'
import { useSpaceActions, useSpaces } from '../lib/data'
import { haptics } from '../lib/haptics'
import { childrenOf, spaceLabel, spacePath } from '../lib/spaces'
import { PAGE, radius, useColors } from '../theme'
import { BottomSheet } from './BottomSheet'
import { Button, Field, Row } from './controls'
import { Icon } from './Icon'
import { Picture } from './Picture'
import { Skeleton } from './Skeleton'
import { Text } from './Text'

// Undefined while they load.
export function SpaceTiles({ spaces }: { spaces: Space[] | undefined }) {
  const c = useColors()
  return (
    <View style={styles.tiles}>
      {spaces
        ? spaces.map(s => (
            <Pressable
              key={s.id}
              onPress={() => router.push({ pathname: '/space/[id]', params: { id: s.id } })}
              accessibilityRole="button"
              accessibilityLabel={`${s.name}, ${s.count} saved`}
              style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.7 : 1 }]}
            >
              <View style={[styles.covers, { backgroundColor: c.panel, borderColor: c.line2 }]}>
                {s.covers
                  .filter(i => i.thumb)
                  .slice(0, 4)
                  .map((i, _n, shown) => (
                    <View
                      key={i.id}
                      // One fills the tile, two share it, more make a square.
                      style={{ width: shown.length > 1 ? '50%' : '100%', height: shown.length > 2 ? '50%' : '100%' }}
                    >
                      <Picture path={i.thumb} style={{ flex: 1, aspectRatio: undefined }} />
                    </View>
                  ))}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text variant="lead" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {s.name}
                </Text>
                <Text variant="label" tone="mute">
                  {s.count}
                </Text>
              </View>
            </Pressable>
          ))
        : Array.from({ length: 6 }, (_, i) => (
            <View key={i} style={styles.tile}>
              <Skeleton height={150} />
              <Skeleton height={13} width="60%" />
            </View>
          ))}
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
  tiles: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: PAGE - 5, rowGap: 20 },
  tile: { width: '50%', paddingHorizontal: 5, gap: 9 },
  covers: {
    height: 150,
    borderRadius: radius.tile,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
})
