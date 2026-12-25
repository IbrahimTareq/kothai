// A card pulled down is read afresh. What says so is Kothai's mark, drawn as far
// as the card is pulled: closed, letting go does it.
import { useState, type ComponentProps, type ReactNode } from 'react'
import { type ScrollView, StyleSheet, View } from 'react-native'
import { GestureDetector, type ScrollView as GestureScrollView, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  interpolate,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { haptics } from '../lib/haptics'
import { useColors } from '../theme'
import { Text } from './Text'

const AT = 74 // pulled this far, it closes
const MOST = 120
const GIVE = 0.55 // it follows the finger by about half, as something held does
const BACK = { damping: 26, stiffness: 260, mass: 0.9 }
const LOOP = 60 // across; a circle, then pressed flat
const PEN = 3.5

type Pan = ComponentProps<typeof GestureScrollView>['simultaneousWith']

export function PullAgain({
  on,
  scrolled,
  onAgain,
  children,
}: {
  on: boolean
  scrolled: SharedValue<number> // it is pulled only from its top
  onAgain: () => void
  /** Its list, which shares the drag (`pan`) and is held still by it (`hold`). */
  children: (pan: Pan, hold: ReturnType<typeof useAnimatedRef<ScrollView>>) => ReactNode
}) {
  const hold = useAnimatedRef<ScrollView>()
  const pulled = useSharedValue(0)
  const held = useSharedValue(false)
  const from = useSharedValue(0)
  const [closed, setClosed] = useState(false)
  const pan = usePanGesture({
    enabled: on,
    activeOffsetY: 14,
    // A sideways drag turns to the save beside it (Pager).
    failOffsetX: [-16, 16],
    onActivate: () => {
      'worklet'
      from.set(Math.max(0, scrolled.get()))
      held.set(true)
    },
    onUpdate: e => {
      'worklet'
      // The list has the drag first; what is left over at its top pulls.
      pulled.set(Math.min(MOST, Math.max(0, e.translationY - from.get()) * GIVE))
      if (pulled.get() > 0) scrollTo(hold, 0, 0, false)
    },
    onDeactivate: e => {
      'worklet'
      held.set(false)
      if (!e.canceled && pulled.get() >= AT) scheduleOnRN(onAgain)
      pulled.set(withSpring(0, { ...BACK, overshootClamping: true }))
    },
  })
  useAnimatedReaction(
    () => held.get() && pulled.get() >= AT,
    (now, before) => {
      if (now === before || before === null) return
      scheduleOnRN(setClosed, now)
      if (held.get()) scheduleOnRN(now ? haptics.arm : haptics.disarm)
    },
  )
  const page = useAnimatedStyle(() => ({ transform: [{ translateY: pulled.get() }] }))
  const behind = useAnimatedStyle(() => ({ opacity: interpolate(pulled.get(), [10, 40], [0, 1], 'clamp') }))
  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1 }}>
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center', gap: 2 }, behind]}
        >
          <Loop pulled={pulled} />
          <Text variant="meta" tone="mute">
            {closed ? 'Let go to read it again' : 'Pull to read it again'}
          </Text>
        </Animated.View>
        <Animated.View style={[{ flex: 1 }, page]}>{children(pan, hold)}</Animated.View>
      </View>
    </GestureDetector>
  )
}

// A ring drawn round to where the pull is. Each half is half a ring turned into
// sight from behind the other: there is nothing here that draws an arc.
function Loop({ pulled }: { pulled: SharedValue<number> }) {
  const right = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${interpolate(pulled.get() / AT, [0.15, 0.575], [-180, 0], 'clamp')}deg` }],
  }))
  const left = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${interpolate(pulled.get() / AT, [0.575, 1], [-180, 0], 'clamp')}deg` }],
  }))
  return (
    <View
      style={{ width: LOOP, height: LOOP, marginVertical: -13, transform: [{ rotateZ: '-8deg' }, { scaleY: 0.5 }] }}
    >
      <Half side="right" turn={right} />
      <Half side="left" turn={left} />
    </View>
  )
}

function Half({ side, turn }: { side: 'left' | 'right'; turn: ReturnType<typeof useAnimatedStyle> }) {
  const c = useColors()
  const half = { position: 'absolute', top: 0, width: LOOP / 2, height: LOOP, overflow: 'hidden' } as const
  const at = side === 'right' ? { left: LOOP / 2 } : { left: 0 }
  const whole = {
    position: 'absolute',
    top: 0,
    left: side === 'right' ? -LOOP / 2 : 0,
    width: LOOP,
    height: LOOP,
  } as const
  return (
    <View style={[half, at]}>
      <Animated.View style={[whole, turn]}>
        <View style={[half, at]}>
          <View style={[whole, styles.ring, { borderColor: c.ink }]} />
        </View>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({ ring: { borderWidth: PEN, borderRadius: LOOP / 2 } })
