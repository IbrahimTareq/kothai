import { router, useSegments } from 'expo-router'
import { TabList, TabSlot, Tabs, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { haptics } from '../lib/haptics'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Text } from './Text'

const TABS = [
  { name: 'index', href: '/', label: 'Everything' },
  { name: 'spaces', href: '/spaces', label: 'Spaces' },
  { name: 'ask', href: '/ask', label: 'Ask' },
  { name: 'settings', href: '/settings', label: 'Settings' },
] as const
const SLOTS = TABS.length + 1 // and + in the middle
const HEIGHT = 52
const DOT = 4
// Unhurried, and it never overshoots.
const GLIDE = { damping: 20, stiffness: 90, overshootClamping: true, reduceMotion: ReduceMotion.System }

// Words, not icons, and a dot that glides to the tab in use. The same bar on
// both phones.
export function AppTabs() {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const at = (useSegments() as string[])[1] ?? 'index'
  const active = Math.max(
    0,
    TABS.findIndex(t => t.name === at),
  )
  const [slot, setSlot] = useState(0)
  const x = useSharedValue(0)
  const shown = useSharedValue(0)
  useEffect(() => {
    if (!slot) return
    const to = (active + (active > 1 ? 1 : 0) + 0.5) * slot - DOT / 2
    if (shown.get()) x.set(withSpring(to, GLIDE))
    else {
      // Placed the first time, not slid in from the edge.
      x.set(to)
      shown.set(withTiming(1, { duration: 300 }))
    }
  }, [active, slot, x, shown])
  const dot = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateX: x.get() }] }))

  const tab = (t: (typeof TABS)[number]) => (
    <TabTrigger key={t.name} name={t.name} asChild>
      <TabLabel label={t.label} />
    </TabTrigger>
  )
  return (
    <Tabs style={{ flex: 1, backgroundColor: c.bg }}>
      <TabSlot />
      <TabList style={{ display: 'none' }}>
        {TABS.map(t => (
          <TabTrigger key={t.name} name={t.name} href={t.href} />
        ))}
      </TabList>
      <View
        style={{
          backgroundColor: c.bg,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: c.line,
          paddingBottom: insets.bottom,
        }}
      >
        <View
          accessibilityRole="tablist"
          style={{ height: HEIGHT, flexDirection: 'row', width: '100%', maxWidth: 720, alignSelf: 'center' }}
          onLayout={e => setSlot(e.nativeEvent.layout.width / SLOTS)}
        >
          {TABS.slice(0, 2).map(tab)}
          <Pressable
            onPress={() => {
              haptics.tap()
              router.push('/capture')
            }}
            accessibilityRole="button"
            accessibilityLabel="Save something"
            style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={[styles.add, { backgroundColor: c.accent }]}>
              <Icon name="add" size={18} color={c.onAccent} />
            </View>
          </Pressable>
          {TABS.slice(2).map(tab)}
          <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: c.ink }, dot]} />
        </View>
      </View>
    </Tabs>
  )
}

function TabLabel({ isFocused, label, style: _style, ref: _ref, ...rest }: TabTriggerSlotProps & { label: string }) {
  return (
    <Pressable
      {...rest}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!isFocused }}
      style={({ pressed }) => [styles.slot, { paddingBottom: 6, opacity: pressed ? 0.6 : 1 }]}
    >
      <Text variant="meta" maxFontSizeMultiplier={1.15} numberOfLines={1} tone={isFocused ? 'ink' : 'mute'}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  add: { width: 38, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', left: 0, top: HEIGHT / 2 + 12, width: DOT, height: DOT, borderRadius: DOT / 2 },
})
