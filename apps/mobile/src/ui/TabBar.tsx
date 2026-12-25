import { useSegments } from 'expo-router'
import { TabList, Tabs, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui'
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
import { useColors } from '../theme'
import { TabPages } from './TabPages'
import { Text } from './Text'

const TABS = [
  { name: 'index', href: '/', label: 'Everything' },
  { name: 'spaces', href: '/spaces', label: 'Spaces' },
  { name: 'ask', href: '/ask', label: 'Ask' },
  { name: 'declutter', href: '/declutter', label: 'Declutter' },
  { name: 'settings', href: '/settings', label: 'Settings' },
] as const
const HEIGHT = 60
const DOT = 4
// Unhurried, and it never overshoots.
const GLIDE = { damping: 20, stiffness: 90, overshootClamping: true, reduceMotion: ReduceMotion.System }

// The bar lies over the screens, so each leaves this much at its end.
export const useTabBarSpace = () => useSafeAreaInsets().bottom + HEIGHT

// Words, not icons, and a dot that glides to the tab in use. The same bar on
// both phones.
export function AppTabs() {
  const c = useColors()
  const { bottom } = useSafeAreaInsets()
  const at = (useSegments() as string[])[1] ?? 'index'
  const active = Math.max(
    0,
    TABS.findIndex(t => t.name === at),
  )
  // The middle of each word, from the left.
  const [middles, setMiddles] = useState<Record<string, number>>({})
  const middle = middles[TABS[active].name]
  const x = useSharedValue(0)
  const shown = useSharedValue(0)
  useEffect(() => {
    if (middle === undefined) return
    const to = middle - DOT / 2
    if (shown.get()) x.set(withSpring(to, GLIDE))
    else {
      // Placed the first time, not slid in from the edge.
      x.set(to)
      shown.set(withTiming(1, { duration: 300 }))
    }
  }, [middle, x, shown])
  const dot = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateX: x.get() }] }))

  const tab = (t: (typeof TABS)[number]) => (
    <View
      key={t.name}
      style={{ flexGrow: 1, flexShrink: 1 }}
      onLayout={({ nativeEvent: { layout } }) => setMiddles(was => ({ ...was, [t.name]: layout.x + layout.width / 2 }))}
    >
      <TabTrigger name={t.name} asChild>
        <TabLabel label={t.label} />
      </TabTrigger>
    </View>
  )
  return (
    <Tabs style={{ flex: 1, backgroundColor: c.bg }}>
      <TabPages tabs={TABS} active={active} />
      <TabList style={{ display: 'none' }}>
        {TABS.map(t => (
          <TabTrigger key={t.name} name={t.name} href={t.href} />
        ))}
      </TabList>
      <View
        accessibilityRole="tablist"
        style={[
          styles.bar,
          { height: HEIGHT + bottom, paddingBottom: bottom, backgroundColor: c.raise, borderTopColor: c.line },
        ]}
      >
        {TABS.map(tab)}
        <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: c.ink }, dot]} />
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
      style={({ pressed }) => [styles.label, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Text variant="meta" maxFontSizeMultiplier={1.15} numberOfLines={1} tone={isFocused ? 'ink' : 'mute'}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    paddingHorizontal: 8,
    borderTopWidth: 1,
  },
  label: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 6 },
  dot: { position: 'absolute', left: 0, top: HEIGHT / 2 + 12, width: DOT, height: DOT, borderRadius: DOT / 2 },
})
