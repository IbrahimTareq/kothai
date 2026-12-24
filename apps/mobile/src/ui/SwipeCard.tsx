import type { Item } from '@kothai/api'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { sideOf, type Side } from '../lib/deck'
import { haptics } from '../lib/haptics'
import { sourceLabel } from '../lib/source'
import { when } from '../lib/when'
import { PAGE, radius, useColors } from '../theme'
import { Icon } from './Icon'
import { Picture } from './Picture'
import { Text } from './Text'

const FLY = { duration: 220, easing: Easing.out(Easing.quad) }
const SETTLE = { damping: 24, stiffness: 240, mass: 0.9 }
// Fading is what reduced motion asks for, so it must not be reduced away.
const FADE = { duration: 180, reduceMotion: ReduceMotion.Never }
const TILT = 8
const awayTo = (side: Side, width: number) => {
  'worklet'
  return (side === 'keep' ? 1.3 : -1.3) * width
}
// Room at both sides of the screen for the phone's own back swipe.
const EDGE = 32

const nameOf = (item: Item) => item.title || sourceLabel(item)

// One card of the deck: on top, waiting beneath, or gone to a side. It stays
// mounted while it flies off and for a while after, so that Undo brings back
// the same card with its picture in place.
export function SwipeCard({
  item,
  gone,
  top,
  onSwipe,
}: {
  item: Item
  gone: Side | null
  top: boolean
  /** Answers whether the card was decided. */
  onSwipe: (side: Side, id: string) => boolean
}) {
  const c = useColors()
  const { width } = useWindowDimensions()
  const still = useReducedMotion()
  const off = gone ? awayTo(gone, width) : 0
  const x = useSharedValue(still ? 0 : off)
  const y = useSharedValue(0)
  const seen = useSharedValue(gone && still ? 0 : 1)
  const from = useSharedValue({ x: 0, y: 0 })
  const held = useSharedValue(false)
  // Where it goes when let go of undecided. Not always the middle: held under
  // one finger while another pressed Keep, a decided card came back over the next.
  const rest = useSharedValue(0)

  useEffect(() => {
    if (still) {
      seen.set(withTiming(gone ? 0 : 1, FADE))
      if (!gone) {
        x.set(0)
        y.set(0)
      }
      return
    }
    rest.set(off)
    if (gone) x.set(withTiming(off, FLY))
    else {
      x.set(withSpring(0, SETTLE))
      y.set(withSpring(0, SETTLE))
    }
  }, [gone, still, off, x, y, seen, rest])

  const decide = (side: Side) => {
    if (onSwipe(side, item.id)) return
    x.set(withSpring(rest.get(), SETTLE))
    y.set(withSpring(0, SETTLE))
  }
  const pan = usePanGesture({
    enabled: top,
    activeOffsetX: [-10, 10],
    failOffsetY: [-20, 20],
    hitSlop: { left: PAGE - EDGE, right: PAGE - EDGE },
    // By where the finger is, not e.translationX: that starts counting where the
    // drag was recognised, so a card pulled right and quickly put back ended
    // left of where it lay, and was let go of.
    onBegin: e => {
      'worklet'
      from.set({ x: e.absoluteX, y: e.absoluteY })
    },
    onActivate: () => {
      'worklet'
      from.set({ x: x.get() - from.get().x, y: y.get() - from.get().y })
      held.set(true)
    },
    onUpdate: e => {
      'worklet'
      x.set(from.get().x + e.absoluteX)
      y.set(from.get().y + e.absoluteY)
    },
    onDeactivate: e => {
      'worklet'
      held.set(false)
      // Cancelled: Android took the touch for its own back gesture.
      const side = e.canceled ? null : sideOf(x.get(), e.velocityX, width)
      if (!side) {
        x.set(withSpring(rest.get(), { ...SETTLE, velocity: e.velocityX }))
        y.set(withSpring(0, { ...SETTLE, velocity: e.velocityY }))
        return
      }
      // A flick decides without having crossed the point that ticks.
      if (!sideOf(x.get(), 0, width)) scheduleOnRN(haptics.select)
      // Here and not only once React has it: the card stood still in between.
      if (!still) x.set(withTiming(awayTo(side, width), FLY))
      scheduleOnRN(decide, side)
    },
  })
  // Not `push`: two quick taps opened the save twice, one over the other.
  const open = () => router.navigate({ pathname: '/item/[id]', params: { id: item.id } })
  // Not a Pressable: that takes any touch that ends on the card for a tap, and a
  // drag too near the edge to be a swipe opened the save.
  const tap = useTapGesture({
    enabled: top,
    maxDistance: 10,
    onActivate: () => {
      'worklet'
      scheduleOnRN(open)
    },
  })
  const gesture = useCompetingGestures(pan, tap)
  useAnimatedReaction(
    () => held.get() && sideOf(x.get(), 0, width) !== null,
    (past, before) => {
      if (past && !before) scheduleOnRN(haptics.select)
    },
  )

  const moved = useAnimatedStyle(() => ({
    opacity: seen.get(),
    transform: [
      { translateX: x.get() },
      { translateY: y.get() },
      { rotateZ: `${interpolate(x.get(), [-width, width], [-TILT, TILT], Extrapolation.CLAMP)}deg` },
    ],
  }))

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        pointerEvents={top ? 'auto' : 'none'}
        accessibilityElementsHidden={!top}
        importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}
        style={[styles.card, { backgroundColor: c.raise, borderColor: c.line }, moved]}
      >
        <View
          accessible={top}
          accessibilityRole="button"
          accessibilityLabel={nameOf(item)}
          accessibilityActions={[
            { name: 'activate', label: 'Open' },
            { name: 'keep', label: 'Keep' },
            { name: 'letGo', label: 'Let go' },
          ]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) =>
            actionName === 'keep' || actionName === 'letGo' ? decide(actionName) : open()
          }
          // iPhone's double tap: only Android sends it as an action.
          onAccessibilityTap={open}
          style={{ flex: 1 }}
        >
          <Face item={item} />
        </View>
        <Stamp x={x} side="keep" />
        <Stamp x={x} side="letGo" />
      </Animated.View>
    </GestureDetector>
  )
}

function Face({ item }: { item: Item }) {
  const c = useColors()
  const picture = item.thumb ?? (item.type === 'image' ? item.file : null)
  const wide = (item.thumbRatio ?? 1) > 1
  const meta = (
    <Text variant="meta" tone="mute" numberOfLines={1}>
      {sourceLabel(item)} · {when(item.createdAt)}
    </Text>
  )
  // As on the wall, a saved picture is all picture. Any other wide one leaves
  // most of a tall card empty, or loses its sides filling it: words go there.
  if (!picture || (wide && item.type !== 'image'))
    return (
      <>
        {picture ? <Picture path={picture} ratio={item.thumbRatio} /> : null}
        <View style={styles.words}>
          <Text variant={picture ? 'title' : 'display'} numberOfLines={picture ? 5 : 7}>
            {nameOf(item)}
          </Text>
          {item.summary ? (
            <Text tone="dim" numberOfLines={6}>
              {item.summary}
            </Text>
          ) : null}
          {meta}
        </View>
      </>
    )
  return (
    <>
      <Picture path={picture} fit={wide ? 'contain' : 'cover'} style={{ flex: 1, aspectRatio: undefined }} />
      <View style={[styles.caption, { borderTopColor: c.line2 }]}>
        {item.type === 'image' ? null : (
          <Text variant="titleSm" numberOfLines={3}>
            {nameOf(item)}
          </Text>
        )}
        {meta}
      </View>
    </>
  )
}

// What letting go of the card here would do, whole at the point where it does.
function Stamp({ x, side }: { x: SharedValue<number>; side: Side }) {
  const c = useColors()
  const { width } = useWindowDimensions()
  const keep = side === 'keep'
  const shown = useAnimatedStyle(() => ({
    opacity: interpolate(keep ? x.get() : -x.get(), [width * 0.1, width * 0.35], [0, 1], Extrapolation.CLAMP),
  }))
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // At the edge that leaves the screen last.
      style={[styles.stamp, keep ? { left: 16 } : { right: 16 }, { backgroundColor: c.accent }, shown]}
    >
      <Icon name={keep ? 'check' : 'trash'} size={16} color={c.onAccent} />
      <Text variant="lead" tone="onAccent" maxFontSizeMultiplier={1.4}>
        {keep ? 'Keep' : 'Let go'}
      </Text>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  card: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  words: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  caption: { padding: 16, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  stamp: {
    position: 'absolute',
    top: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
})
