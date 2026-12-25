import { useState } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useHasPiles, useManyActions } from '../lib/data'
import { haptics } from '../lib/haptics'
import { saves } from '../lib/pick'
import { PAGE, radius, useColors } from '../theme'
import { useConfirm } from './Confirm'
import { IconButton } from './controls'
import { NewSpace, SpaceFor } from './Spaces'
import { Text } from './Text'

// What can be done to the cards that are picked, in place of what floats there.
export function PickBar({
  picked,
  bottom,
  onDone,
}: {
  picked: ReadonlySet<string>
  bottom: number // what it must clear
  /** With those it could not be done to, which stay picked. */
  onDone: (left?: string[]) => void
}) {
  const c = useColors()
  const confirm = useConfirm()
  const trash = useHasPiles(true)
  const { remove, put, busy } = useManyActions()
  const [choosing, setChoosing] = useState(false)
  const [naming, setNaming] = useState(false)
  const ids = [...picked]
  return (
    <>
      <Animated.View
        entering={FadeInDown.duration(180)}
        exiting={FadeOutDown.duration(140)}
        style={[styles.bar, { bottom: bottom + 12, backgroundColor: c.raise, borderColor: c.line }]}
      >
        <IconButton icon="close" size={18} label="Stop picking" onPress={() => onDone()} />
        <Text variant="ui" style={{ flex: 1 }} accessibilityLiveRegion="polite" numberOfLines={1}>
          {`${picked.size} selected`}
        </Text>
        <Act label="Add to space" disabled={busy} onPress={() => setChoosing(true)} />
        <Act
          label="Delete"
          danger
          disabled={busy}
          onPress={() =>
            confirm({
              title: `Delete ${saves(ids.length)}?`,
              body: `${ids.length === 1 ? 'It goes' : 'They go'} from your library on every device. ${trash ? `You can restore ${ids.length === 1 ? 'it' : 'them'} in Settings for 30 days.` : 'This cannot be undone.'}`,
              confirm: 'Delete',
              onConfirm: () => remove(ids).then(onDone),
            })
          }
        />
      </Animated.View>
      <SpaceFor
        items={ids}
        open={choosing}
        onClose={() => setChoosing(false)}
        onPick={space => {
          setChoosing(false)
          put(ids, space).then(onDone)
        }}
        onNew={() => {
          setChoosing(false)
          setNaming(true)
        }}
      />
      <NewSpace open={naming} onClose={() => setNaming(false)} onMade={space => put(ids, space).then(onDone)} />
    </>
  )
}

function Act({
  label,
  danger,
  disabled,
  onPress,
}: {
  label: string
  danger?: boolean
  disabled: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      accessibilityRole="button"
      style={({ pressed }) => ({
        minHeight: 48,
        justifyContent: 'center',
        paddingHorizontal: 10,
        opacity: disabled || pressed ? 0.5 : 1,
      })}
    >
      <Text variant="ui" tone={danger ? 'danger' : 'ink'} maxFontSizeMultiplier={1.4}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: PAGE,
    right: PAGE,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: 8,
    borderWidth: 1,
    borderRadius: radius.composer,
  },
})
