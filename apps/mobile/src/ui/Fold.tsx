import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Text } from './Text'

// A quiet line of an opened save: what is there, and how much of it. It opens in
// place, or with `onPress` goes somewhere. Everything a save holds stood open on
// one page before, and the first screen of a video was a wall of it.
export function Fold({
  title,
  detail,
  open: start = false,
  onPress,
  children,
}: {
  title: string
  detail?: string
  open?: boolean
  onPress?: () => void
  children?: ReactNode
}) {
  const c = useColors()
  const [open, setOpen] = useState(start)
  return (
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }}>
      <Pressable
        onPress={onPress ?? (() => setOpen(v => !v))}
        accessibilityRole="button"
        accessibilityLabel={detail ? `${title}, ${detail}` : title}
        accessibilityState={onPress ? undefined : { expanded: open }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: 52,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text style={{ flexShrink: 0 }}>{title}</Text>
        <Text variant="meta" tone="mute" numberOfLines={1} style={{ flex: 1, textAlign: 'right' }}>
          {detail}
        </Text>
        <Icon name={onPress ? 'forward' : open ? 'up' : 'down'} size={14} color={c.mute} />
      </Pressable>
      {open && !onPress ? <View style={{ paddingTop: 2, paddingBottom: 18 }}>{children}</View> : null}
    </View>
  )
}
