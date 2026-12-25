// Kothai's mark, as a pen draws it: as far round as something has come, or going
// round for as long as something takes.
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { useColors } from '../theme'

const FLAT = 0.5 // a circle, pressed
const TILT = '-8deg'

// Each half is half a ring turned into sight from behind the other: there is
// nothing here that draws an arc.
export function Loop({
  drawn,
  size = 60,
  pen = 3.5,
  color,
  track,
}: {
  drawn: SharedValue<number>
  size?: number
  pen?: number
  color?: string
  track?: boolean // the rest of the way, faint
}) {
  const c = useColors()
  const right = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${interpolate(drawn.get(), [0.15, 0.575], [-180, 0], 'clamp')}deg` }],
  }))
  const left = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${interpolate(drawn.get(), [0.575, 1], [-180, 0], 'clamp')}deg` }],
  }))
  const look = { size, pen, color }
  return (
    <View
      style={{
        width: size,
        height: size,
        marginVertical: (-size * (1 - FLAT)) / 2 + 2,
        transform: [{ rotateZ: TILT }, { scaleY: FLAT }],
      }}
    >
      {track ? (
        <View style={[StyleSheet.absoluteFill, { borderWidth: pen, borderRadius: size / 2, borderColor: c.line }]} />
      ) : null}
      <Half side="right" turn={right} {...look} />
      <Half side="left" turn={left} {...look} />
    </View>
  )
}

/** The pen going round and round. Turned before it is pressed flat, it follows the
 * loop and does not tumble. */
export function LoopTurning({ size = 26, pen = 2.5, color }: { size?: number; pen?: number; color?: string }) {
  const c = useColors()
  const turn = useSharedValue(0)
  useEffect(() => {
    // Not with reduced motion, which stops it by itself: what it stands beside says the same.
    turn.set(withRepeat(withTiming(360, { duration: 1300, easing: Easing.inOut(Easing.quad) }), -1))
    return () => cancelAnimation(turn)
  }, [turn])
  const turned = useAnimatedStyle(() => ({ transform: [{ rotateZ: `${turn.get()}deg` }] }))
  const ink = color ?? c.ink
  return (
    <View
      style={{
        width: size,
        height: size,
        marginVertical: (-size * (1 - FLAT)) / 2,
        transform: [{ rotateZ: TILT }, { scaleY: FLAT }],
      }}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { borderWidth: pen, borderRadius: size / 2, borderColor: ink, borderRightColor: 'transparent' },
          turned,
        ]}
      />
    </View>
  )
}

function Half({
  side,
  turn,
  size,
  pen,
  color,
}: {
  side: 'left' | 'right'
  turn: ReturnType<typeof useAnimatedStyle>
  size: number
  pen: number
  color?: string
}) {
  const c = useColors()
  const half = { position: 'absolute', top: 0, width: size / 2, height: size, overflow: 'hidden' } as const
  const at = side === 'right' ? { left: size / 2 } : { left: 0 }
  const whole = {
    position: 'absolute',
    top: 0,
    left: side === 'right' ? -size / 2 : 0,
    width: size,
    height: size,
  } as const
  return (
    <View style={[half, at]}>
      <Animated.View style={[whole, turn]}>
        <View style={[half, at]}>
          <View style={[whole, { borderWidth: pen, borderRadius: size / 2, borderColor: color ?? c.ink }]} />
        </View>
      </Animated.View>
    </View>
  )
}
