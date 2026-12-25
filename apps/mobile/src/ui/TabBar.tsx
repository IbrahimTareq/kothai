import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { router, useSegments } from 'expo-router'
import { TabList, Tabs, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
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
import { TabPages } from './TabPages'
import { Text } from './Text'

const TABS = [
  { name: 'index', href: '/', label: 'Everything' },
  { name: 'spaces', href: '/spaces', label: 'Spaces' },
  { name: 'ask', href: '/ask', label: 'Ask' },
  { name: 'settings', href: '/settings', label: 'Settings' },
] as const
const HEIGHT = 60
const ADD = 52
const RISE = 21 // how far + stands above the bar
const DIP = 88 // the room the dip takes between the words
const DOT = 4
// Unhurried, and it never overshoots.
const GLIDE = { damping: 20, stiffness: 90, overshootClamping: true, reduceMotion: ReduceMotion.System }

// The screens run on behind the bar, to show in its dip, so each leaves this
// much at its end.
export const useTabBarSpace = () => useSafeAreaInsets().bottom + HEIGHT + RISE

// The bar's shape, dipping under +. An image, since React Native cannot draw a
// curve that is not a corner.
function outline(width: number, height: number, fill: string, ink: string) {
  const m = width / 2
  const edge = [
    `M0 .5H${m - 54}C${m - 41} .5 ${m - 37} 9 ${m - 31} 20C${m - 24} 33 ${m - 14} 38 ${m} 38`,
    `C${m + 14} 38 ${m + 24} 33 ${m + 31} 20C${m + 37} 9 ${m + 41} .5 ${m + 54} .5H${width}`,
  ].join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path d="${edge}V${height}H0Z" fill="${fill}"/><path d="${edge}" fill="none" stroke="${ink}" stroke-opacity=".14"/></svg>`
  // base64, or Android's image loader refuses it and draws no bar.
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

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
  const width = useWindowDimensions().width
  // The middle of each word, from the left of its half.
  const [middles, setMiddles] = useState<Record<string, number>>({})
  const middle = middles[TABS[active].name]
  const x = useSharedValue(0)
  const shown = useSharedValue(0)
  useEffect(() => {
    if (middle === undefined) return
    const to = (active > 1 ? (width + DIP) / 2 : 0) + middle - DOT / 2
    if (shown.get()) x.set(withSpring(to, GLIDE))
    else {
      // Placed the first time, not slid in from the edge.
      x.set(to)
      shown.set(withTiming(1, { duration: 300 }))
    }
  }, [active, middle, width, x, shown])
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
      {/* A black + was lost over a dark picture, and the dip with it. */}
      <LinearGradient
        pointerEvents="none"
        colors={[`${c.bg}00`, c.bg]}
        locations={[0, 0.55]}
        style={[styles.fade, { height: bottom + HEIGHT + RISE + 40 }]}
      />
      {/* As tall as + reaches: Android gives no touch outside a parent's edges. */}
      <View pointerEvents="box-none" style={[styles.dock, { height: HEIGHT + RISE + bottom }]}>
        <View accessibilityRole="tablist" style={[styles.bar, { height: HEIGHT + bottom, paddingBottom: bottom }]}>
          <Image
            source={outline(width, HEIGHT + bottom, c.raise, c.ink)}
            style={StyleSheet.absoluteFill}
            accessible={false}
          />
          <View style={styles.half}>{TABS.slice(0, 2).map(tab)}</View>
          <View style={{ width: DIP }} />
          <View style={styles.half}>{TABS.slice(2).map(tab)}</View>
          <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: c.ink }, dot]} />
        </View>
        <Pressable
          onPress={() => {
            haptics.tap()
            router.push('/capture')
          }}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Save something"
          style={({ pressed }) => [
            styles.add,
            { left: (width - ADD) / 2, backgroundColor: c.accent, transform: [{ scale: pressed ? 0.94 : 1 }] },
          ]}
        >
          <Icon name="add" size={22} color={c.onAccent} />
        </Pressable>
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
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row' },
  half: { flex: 1, flexDirection: 'row', paddingHorizontal: 8 },
  label: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 6 },
  add: {
    position: 'absolute',
    top: 0,
    width: ADD,
    height: ADD,
    borderRadius: ADD / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { position: 'absolute', left: 0, top: HEIGHT / 2 + 12, width: DOT, height: DOT, borderRadius: DOT / 2 },
})
