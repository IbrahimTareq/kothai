// A card pulled down is read afresh. What says so is Kothai's mark, drawn as far
// as the card is pulled: closed, letting go does it.
import { useState, type ComponentProps, type ReactNode } from 'react'
import { type ScrollView, useWindowDimensions, View } from 'react-native'
import { GestureDetector, type ScrollView as GestureScrollView, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  interpolate,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { haptics } from '../lib/haptics'
import { Loop } from './Loop'
import { Text } from './Text'

// How much of the screen the finger crosses to close it. At a seventh it closed
// too soon (Ibrahim, 2026-12-26). Not a whole half: a thumb that starts in the
// middle has no more than that left below it.
const REACH = 0.4
const PAST = 46 // how much further it still gives
const GIVE = 0.55 // it follows the finger by about half, as something held does
const BACK = { damping: 26, stiffness: 260, mass: 0.9 }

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
  const { height } = useWindowDimensions()
  const closes = height * REACH * GIVE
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
      pulled.set(Math.min(closes + PAST, Math.max(0, e.translationY - from.get()) * GIVE))
      if (pulled.get() > 0) scrollTo(hold, 0, 0, false)
    },
    onDeactivate: e => {
      'worklet'
      held.set(false)
      if (!e.canceled && pulled.get() >= closes) scheduleOnRN(onAgain)
      pulled.set(withSpring(0, { ...BACK, overshootClamping: true }))
    },
  })
  useAnimatedReaction(
    () => held.get() && pulled.get() >= closes,
    (now, before) => {
      if (now === before || before === null) return
      scheduleOnRN(setClosed, now)
      if (held.get()) scheduleOnRN(now ? haptics.arm : haptics.disarm)
    },
  )
  const drawn = useDerivedValue(() => pulled.get() / closes)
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
          <Loop drawn={drawn} />
          <Text variant="meta" tone="mute">
            {closed ? 'Let go to read it again' : 'Pull to read it again'}
          </Text>
        </Animated.View>
        <Animated.View style={[{ flex: 1 }, page]}>{children(pan, hold)}</Animated.View>
      </View>
    </GestureDetector>
  )
}
