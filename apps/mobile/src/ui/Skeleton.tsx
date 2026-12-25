import { useEffect } from 'react'
import type { DimensionValue, StyleProp, ViewStyle } from 'react-native'
import Animated, { makeMutable, ReduceMotion, useAnimatedStyle, withRepeat, withTiming } from 'react-native-reanimated'
import { useColors } from '../theme'

// One clock for everything that waits, so they breathe together.
const pulse = makeMutable(1)
let started = false
function start() {
  if (started) return
  started = true
  pulse.set(
    withRepeat(
      withTiming(0.5, { duration: 600, reduceMotion: ReduceMotion.System }),
      -1,
      true,
      undefined,
      ReduceMotion.System,
    ),
  )
}

export function useBreath() {
  useEffect(start, [])
  return useAnimatedStyle(() => ({ opacity: pulse.get() }))
}

export function Skeleton({
  width = '100%',
  height,
  style,
}: {
  width?: DimensionValue
  height: number
  style?: StyleProp<ViewStyle>
}) {
  const c = useColors()
  const breath = useBreath()
  return (
    <Animated.View
      accessible={false}
      style={[{ width, height, borderRadius: 4, backgroundColor: c.line2 }, breath, style]}
    />
  )
}
