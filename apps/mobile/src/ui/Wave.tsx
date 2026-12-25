// What the microphone hears: a line of dots coming in from the right, each
// stretched by how loud it was. From Qasd's VoiceWaveform.
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { useColors } from '../theme'

const DOT = 3
const STEP = DOT + 4
const TALL = 22
const TICK = 80

export function Wave({ level }: { level: SharedValue<number> }) {
  const still = useReducedMotion()
  const [count, setCount] = useState(0)
  const heard = useSharedValue<number[]>([])
  const shift = useSharedValue(0)
  useEffect(() => {
    if (!count) return
    heard.set(Array(count).fill(0))
    const id = setInterval(() => {
      const past = heard.get()
      // Eased by the one before, or they flicker rather than swell.
      heard.set([...past.slice(1), (past.at(-1) ?? 0) * 0.35 + level.get() * 0.65])
      if (still) return
      shift.set(STEP)
      shift.set(withTiming(0, { duration: TICK, easing: Easing.linear }))
    }, TICK)
    return () => clearInterval(id)
  }, [count, level, heard, shift, still])
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: shift.get() }] }))
  return (
    <View
      accessible
      accessibilityLabel="Listening"
      onLayout={e => setCount(Math.max(1, Math.floor(e.nativeEvent.layout.width / STEP)))}
      style={{ flex: 1, height: TALL, overflow: 'hidden', justifyContent: 'center' }}
    >
      <Animated.View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }, row]}>
        {Array.from({ length: count }, (_, i) => (
          <Bar key={i} at={i} heard={heard} />
        ))}
      </Animated.View>
    </View>
  )
}

function Bar({ at, heard }: { at: number; heard: SharedValue<number[]> }) {
  const c = useColors()
  const tall = useAnimatedStyle(() => {
    // Under a whisper it stays a dot.
    const v = Math.max(0, (heard.get()[at] ?? 0) - 0.08) / 0.7
    return { height: DOT + (TALL - DOT) * Math.min(1, v) }
  })
  return <Animated.View style={[{ width: DOT, borderRadius: DOT / 2, backgroundColor: c.ink }, tall]} />
}
