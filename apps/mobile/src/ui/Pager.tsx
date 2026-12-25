import { useEffect, useRef, type ReactNode } from 'react'
import { Keyboard, StyleSheet, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { landOn } from '../lib/pages'

const TURN = { damping: 30, stiffness: 260, overshootClamping: true, reduceMotion: ReduceMotion.System }
// Room at the left for the phone's own back swipe.
const EDGE = 32
const NEVER = 1e6

// Pages side by side, turned with a sideways swipe: the tabs, and the saves of
// a list. `children` draws them, each in a <Page>.
export function Pager({
  count,
  active,
  over,
  onBegin,
  onTurn,
  children,
}: {
  count: number
  active: number
  /** Opened over another screen, which a swipe right can also go back to. */
  over?: boolean
  /** A swipe has started: the pages beside this one are about to be seen. */
  onBegin: (page: number) => void
  onTurn: (page: number) => void
  children: (at: SharedValue<number>) => ReactNode
}) {
  const width = useWindowDimensions().width
  const last = count - 1
  // In pages: 1.5 is halfway from the second to the third.
  const at = useSharedValue(active)
  const from = useSharedValue(active)
  const start = useSharedValue(active)

  // A page chosen some other way is there at once; a swiped one is already gliding in.
  const swipedTo = useRef(active)
  useEffect(() => {
    if (swipedTo.current === active) return
    swipedTo.current = active
    from.set(active)
    at.set(active)
  }, [active, at, from])

  const begin = (page: number) => {
    // Search's keyboard stayed up over the next tab.
    Keyboard.dismiss()
    onBegin(page)
  }
  const turn = (page: number) => {
    swipedTo.current = page
    onTurn(page)
  }
  const pan = usePanGesture({
    enabled: count > 1,
    // Later than a list starts to scroll, so the filters under Search keep theirs.
    // On the first page there is only back to swipe right to.
    activeOffsetX: [-16, over && active === 0 ? NEVER : 16],
    failOffsetY: [-12, 12],
    hitSlop: over ? { left: -EDGE } : undefined,
    onActivate: () => {
      'worklet'
      start.set(at.get())
      scheduleOnRN(begin, from.get())
    },
    onUpdate: e => {
      'worklet'
      const to = start.get() - e.translationX / width
      at.set(Math.min(last, from.get() + 1, Math.max(0, from.get() - 1, to)))
    },
    onDeactivate: e => {
      'worklet'
      const speed = -e.velocityX / width
      // Cancelled: Android took the touch for its own back gesture.
      const to = e.canceled ? from.get() : landOn(from.get(), at.get(), speed, last)
      at.set(withSpring(to, { ...TURN, velocity: speed }))
      if (to === from.get()) return
      from.set(to)
      scheduleOnRN(turn, to)
    },
  })

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={styles.pages}>{children(at)}</Animated.View>
    </GestureDetector>
  )
}

export function Page({
  page,
  at,
  focused,
  children,
}: {
  page: number
  at: SharedValue<number>
  focused: boolean
  children: ReactNode
}) {
  const width = useWindowDimensions().width
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: (page - at.get()) * width }] }))
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, place]}
      pointerEvents={focused ? 'auto' : 'none'}
      accessibilityElementsHidden={!focused}
      importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </Animated.View>
  )
}

const styles = StyleSheet.create({ pages: { flex: 1, overflow: 'hidden' } })
