// A space as a pocket: its newest saves stick out of the top, and its name is on
// the front. Large on the Spaces page, small while saves are dealt into them.
import type { SortCard } from '@kothai/api'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { radius, useColors } from '../theme'
import { Picture } from './Picture'
import { useBreath } from './Skeleton'
import { Text } from './Text'

const SPRING = { damping: 16, stiffness: 180, mass: 0.8 }
const TAB = 9

export interface Slot {
  x: number
  y: number
  tilt: number
}
export interface Shape {
  card: { width: number; height: number }
  peek: number // how far down the front begins
  slots: Slot[] // the newest in the middle, on top of the other two
}

export function pocketShape(width: number, small = false): Shape {
  const card = { width: width * 0.44, height: width * 0.62 }
  return {
    card,
    peek: width * (small ? 0.4 : 0.48),
    slots: [
      { x: width * 0.28, y: 0, tilt: -1 },
      { x: width * 0.08, y: width * 0.09, tilt: -8 },
      { x: width * 0.48, y: width * 0.07, tilt: 7 },
    ],
  }
}

// The newest last, over the others.
const DRAWN = [1, 2, 0]

export function Pocket({
  name,
  count,
  cards,
  width,
  small,
  peek = 'out',
  peekAfter = 0,
  onPress,
  children,
}: {
  name: string
  count: number
  cards: (SortCard | null | undefined)[] // by slot
  width: number
  small?: boolean
  /** Whether its saves are out, wait inside, or come up now. */
  peek?: 'out' | 'in' | 'rise'
  peekAfter?: number
  onPress?: () => void
  /** On its way in: over the saves there are, and behind the front. */
  children?: ReactNode
}) {
  const shape = pocketShape(width, small)
  const held = useSharedValue(0)
  const inside = useSharedValue(peek === 'out' ? 0 : 1)
  useEffect(() => {
    if (peek === 'rise') inside.set(withDelay(peekAfter, withSpring(0, SPRING)))
  }, [peek, peekAfter, inside])
  const saved = `${count.toLocaleString('en')} save${count === 1 ? '' : 's'}`
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      onPressIn={() => held.set(withSpring(1, SPRING))}
      onPressOut={() => held.set(withSpring(0, SPRING))}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${name}, ${saved}`}
      style={{ width, paddingTop: shape.peek }}
    >
      {DRAWN.map(i => {
        const card = cards[i]
        return card ? (
          <Out key={i} slot={shape.slots[i]} shape={shape} held={held} inside={inside}>
            <SaveCard card={card} {...shape.card} />
          </Out>
        ) : null
      })}
      {children}
      <Front small={small}>
        <Text variant={small ? 'meta' : 'lead'} numberOfLines={small ? 1 : 2} maxFontSizeMultiplier={small ? 1.3 : 1.6}>
          {name}
        </Text>
        <Text variant="meta" tone="mute" numberOfLines={1} maxFontSizeMultiplier={small ? 1.3 : 1.6}>
          {small ? count.toLocaleString('en') : saved}
        </Text>
      </Front>
    </Pressable>
  )
}

function Out({
  slot,
  shape,
  held,
  inside,
  children,
}: {
  slot: Slot
  shape: Shape
  held: SharedValue<number>
  inside: SharedValue<number>
  children: ReactNode
}) {
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateY: inside.get() * (shape.peek - slot.y) - held.get() * 7 }, { rotateZ: `${slot.tilt}deg` }],
  }))
  return <Animated.View style={[styles.out, { left: slot.x, top: slot.y }, moved]}>{children}</Animated.View>
}

// The tab is a piece of its own whose foot the front covers: one outline round
// both would need a drawing library.
function Front({ small, children }: { small?: boolean; children?: ReactNode }) {
  const c = useColors()
  const look = { backgroundColor: c.raise, borderColor: c.line }
  return (
    <View>
      <View style={[styles.tab, look]} />
      <View style={[styles.front, look, small ? styles.frontSmall : styles.frontLarge]}>{children}</View>
      <View style={[styles.seam, { backgroundColor: c.raise }]} />
    </View>
  )
}

/** A save as a small card: its picture, or its title where there is none. */
export function SaveCard({ card, width, height }: { card: SortCard; width: number; height: number }) {
  const c = useColors()
  return (
    // The page's colour round each is what tells one from the next.
    <View style={[styles.card, { width, height, borderColor: c.bg, backgroundColor: c.bg }]}>
      {card.thumb ? (
        <Picture path={card.thumb} style={{ flex: 1, aspectRatio: undefined, borderRadius: radius.tile }} />
      ) : (
        <View style={[styles.words, { backgroundColor: c.raise, borderColor: c.line }]}>
          <Text variant="meta" style={styles.title} maxFontSizeMultiplier={1} numberOfLines={3}>
            {card.title}
          </Text>
        </View>
      )}
    </View>
  )
}

export function PocketSkeleton({ width }: { width: number }) {
  const breath = useBreath()
  return (
    <Animated.View accessible={false} style={[{ width, paddingTop: pocketShape(width).peek }, breath]}>
      <Front>
        <View style={{ height: 40 }} />
      </Front>
    </Animated.View>
  )
}

/** Comes from where the small pocket was, and grows to its own place. Only as it
 * arrives: `from` later on changes nothing. */
export function Grown({ from, children }: { from?: DOMRect; children: ReactNode }) {
  const [origin] = useState(from)
  const place = useRef<ComponentRef<typeof View>>(null)
  const left = useSharedValue(origin ? 1 : 0) // of the way
  const start = useSharedValue({ x: 0, y: 0, scale: 1 })
  // Until it is measured: for a frame it stood full size over the small ones.
  const seen = useSharedValue(origin ? 0 : 1)
  useLayoutEffect(() => {
    const at = place.current?.getBoundingClientRect()
    seen.set(1)
    if (!origin || !at?.width) return left.set(0)
    start.set({
      x: origin.x + origin.width / 2 - (at.x + at.width / 2),
      y: origin.y + origin.height / 2 - (at.y + at.height / 2),
      scale: origin.width / at.width,
    })
    // Not a spring: past its place, one at the side was off the screen.
    left.set(withTiming(0, { duration: 520, easing: Easing.out(Easing.cubic) }))
  }, [origin, left, start, seen])
  const grown = useAnimatedStyle(() => {
    const { x, y, scale } = start.get()
    const way = left.get()
    return {
      opacity: seen.get(),
      transform: [{ translateX: x * way }, { translateY: y * way }, { scale: 1 + (scale - 1) * way }],
    }
  })
  return (
    <View ref={place}>
      <Animated.View style={grown}>{children}</Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  out: { position: 'absolute' },
  tab: {
    position: 'absolute',
    left: 0,
    top: -TAB,
    width: '38%',
    height: TAB + radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
  },
  front: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
    borderTopLeftRadius: 0,
    justifyContent: 'flex-end',
  },
  frontLarge: { minHeight: 92, padding: 12, gap: 2 },
  frontSmall: { minHeight: 54, paddingHorizontal: 9, paddingVertical: 8 },
  // Over the line the front draws under its tab.
  seam: {
    position: 'absolute',
    left: StyleSheet.hairlineWidth,
    top: 0,
    width: '37%',
    height: 1,
  },
  card: { borderWidth: 1.5, borderRadius: radius.tile + 1.5, overflow: 'hidden' },
  words: { flex: 1, padding: 5, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.tile },
  title: { fontSize: 8, lineHeight: 10, letterSpacing: 0 },
})
