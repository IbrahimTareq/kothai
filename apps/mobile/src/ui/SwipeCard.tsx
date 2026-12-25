import type { Item } from '@kothai/api'
import { router } from 'expo-router'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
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
import { FAR, sideOf, type Side } from '../lib/deck'
import { haptics } from '../lib/haptics'
import { sourceLabel, savedFrom } from '../lib/source'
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

// How far a card leans while it waits: its own always, so it does not turn over
// in the pile. The one on top lies straight.
const LEANS = [-6, 5, -3, 7, -5, 4]
const leanOf = (id: string) => LEANS[[...id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % LEANS.length]

// One card of the deck: on top, waiting beneath, or gone to a side. It stays
// mounted while it flies off and for a while after, so that Undo brings back
// the same card with its picture in place.
export function SwipeCard({
  item,
  gone,
  top,
  depth,
  pull,
  onSwipe,
}: {
  item: Item
  gone: Side | null
  top: boolean
  depth: number // how many lie on it
  /** How near it is held to being decided: 1 is kept, -1 let go of. The buttons fill by it. */
  pull: SharedValue<number>
  /** Answers whether the card was decided. */
  onSwipe: (side: Side, id: string) => boolean
}) {
  const { width } = useWindowDimensions()
  const still = useReducedMotion()
  const off = gone ? awayTo(gone, width) : 0
  const x = useSharedValue(still ? 0 : off)
  const y = useSharedValue(0)
  const seen = useSharedValue(gone && still ? 0 : 1)
  // One joins the bottom of the pile unseen, and comes up through it.
  const joined = useSharedValue(top || gone ? 1 : 0)
  const under = useSharedValue(depth)
  useEffect(() => {
    joined.set(withTiming(1, FADE))
    under.set(still ? depth : withSpring(depth, SETTLE))
  }, [depth, still, joined, under])
  const lean = leanOf(item.id)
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
    pull.set(withTiming(0, FLY))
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
      pull.set(Math.max(-1, Math.min(1, x.get() / (width * FAR))))
    },
    onDeactivate: e => {
      'worklet'
      held.set(false)
      // Cancelled: Android took the touch for its own back gesture.
      const side = e.canceled ? null : sideOf(x.get(), e.velocityX, width)
      if (!side) {
        x.set(withSpring(rest.get(), { ...SETTLE, velocity: e.velocityX }))
        y.set(withSpring(0, { ...SETTLE, velocity: e.velocityY }))
        pull.set(withTiming(0, FLY))
        return
      }
      // A flick decides without having crossed the point that is felt.
      if (!sideOf(x.get(), 0, width)) scheduleOnRN(haptics.arm)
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
      if (past && !before) scheduleOnRN(haptics.arm)
      // Not when the finger lifts, which ends the hold too.
      if (!past && before && held.get()) scheduleOnRN(haptics.disarm)
    },
  )

  const moved = useAnimatedStyle(() => ({
    opacity: seen.get() * joined.get(),
    transform: [
      { translateX: x.get() },
      { translateY: y.get() },
      { rotateZ: `${interpolate(x.get(), [-width, width], [-TILT, TILT], Extrapolation.CLAMP)}deg` },
    ],
  }))

  const lying = useAnimatedStyle(() => ({
    transform: [
      { translateY: under.get() * -4 },
      { rotateZ: `${Math.min(1, under.get()) * lean}deg` },
      { scale: 1 - under.get() * 0.03 },
    ],
  }))
  // Only what is on top is named: three titles would be read through each other.
  const named = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - under.get() * 2) }))

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        pointerEvents={top ? 'auto' : 'none'}
        accessibilityElementsHidden={!top}
        importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}
        style={[StyleSheet.absoluteFill, moved]}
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
          <Face item={item} lying={lying} named={named}>
            <Stamp x={x} side="keep" />
            <Stamp x={x} side="letGo" />
          </Face>
        </View>
      </Animated.View>
    </GestureDetector>
  )
}

type Moving = ComponentProps<typeof Animated.View>['style']

// The picture in its own shape with room around it, and what it is under it. A
// save with none is a card of its words.
function Face({ item, lying, named, children }: { item: Item; lying: Moving; named: Moving; children: ReactNode }) {
  const c = useColors()
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const picture = item.thumb ?? (item.type === 'image' ? item.file : null)
  const ratio = picture ? (item.thumbRatio ?? 3 / 4) : 3 / 4
  const width = Math.min(room.width * (ratio > 1 ? 0.9 : 0.72), room.height * ratio)
  return (
    <View style={{ flex: 1, gap: 22 }}>
      {/* One middle for every shape, so that they lie on one another. */}
      <View
        style={{ flex: 1, marginTop: 16, alignItems: 'center', justifyContent: 'center' }}
        onLayout={e => setRoom(e.nativeEvent.layout)}
      >
        {width ? (
          // The page's colour round each is what tells one from the next.
          <Animated.View style={[{ borderRadius: radius.tile + 2, borderWidth: 2, borderColor: c.bg }, lying]}>
            {picture ? (
              <Picture path={picture} ratio={ratio} style={{ width, borderRadius: radius.tile }} />
            ) : (
              <View style={[styles.words, { width, backgroundColor: c.raise, borderColor: c.line }]}>
                <Text variant="title" numberOfLines={5}>
                  {nameOf(item)}
                </Text>
                {item.summary ? (
                  <Text tone="dim" numberOfLines={6}>
                    {item.summary}
                  </Text>
                ) : null}
              </View>
            )}
            {children}
          </Animated.View>
        ) : null}
      </View>
      {/* Two lines' room whatever the title, or the pile moved between cards. */}
      <Animated.View style={[{ minHeight: 72, paddingHorizontal: 24, gap: 6 }, named]}>
        {picture && item.type !== 'image' ? (
          <Text variant="lead" numberOfLines={2} style={{ textAlign: 'center' }}>
            {nameOf(item)}
          </Text>
        ) : null}
        <Text variant="meta" tone="mute" style={{ textAlign: 'center' }}>
          {savedFrom(item)}
        </Text>
      </Animated.View>
    </View>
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
      style={[styles.stamp, { backgroundColor: c.accent }, shown]}
    >
      <Icon name={keep ? 'check' : 'trash'} size={16} color={c.onAccent} />
      <Text variant="lead" tone="onAccent" maxFontSizeMultiplier={1.4}>
        {keep ? 'Keep' : 'Let go'}
      </Text>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  words: {
    aspectRatio: 3 / 4,
    justifyContent: 'center',
    padding: 20,
    gap: 14,
    borderRadius: radius.tile,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stamp: {
    position: 'absolute',
    top: 16,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
})
