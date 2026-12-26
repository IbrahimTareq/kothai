// A sort of the library as it goes: a pile of saves, the spaces they will have, and
// cards dealt from one to the other. Each is a real save, on its way to where the
// model put it.
import type { SortCard, SortNow, Space } from '@kothai/api'
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  ZoomIn,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { flightsOf, LOOK_MS, type Flight } from '../lib/deal'
import { PAGE } from '../theme'
import { Pocket, pocketShape, SaveCard, type Shape } from './Pocket'

const GAP = 10
const PILE = { width: 58, height: 80, room: 112 }
const FLY_MS = 620

/** Where each small pocket is, by name, for the page's own to grow from. */
export type Spots = RefObject<Map<string, ComponentRef<typeof View>>>

type Flying = Flight & { slot: number }
type Held = Record<string, (SortCard | null)[]>

const asCard = ({ id, title, thumb }: Space['covers'][number]): SortCard => ({ id, title, thumb })

export function Deal({ now, spaces, spots }: { now: SortNow; spaces: Space[]; spots: Spots }) {
  const still = useReducedMotion()
  const { width: screen } = useWindowDimensions()
  const wide = screen - 2 * PAGE
  const width = Math.floor((wide - 2 * GAP) / 3)
  // One it had before the sort starts with what is in it.
  const old = new Map(spaces.map(s => [s.id, s]))
  const [held, setHeld] = useState<Held>(() => Object.fromEntries(now.spaces.map(s => [s.name, s.cards.toReversed()])))
  const [flying, setFlying] = useState<Flying[]>([])
  const before = useRef(now)
  const turn = useRef(new Map<string, number>())

  useEffect(() => {
    const flights = flightsOf(before.current, now, turn.current).map(f => {
      const n = turn.current.get(f.space) ?? 0
      turn.current.set(f.space, n + 1)
      return { ...f, slot: 2 - (n % 3) }
    })
    before.current = now
    if (flights.length) setFlying(all => [...all, ...flights])
  }, [now])

  const land = (f: Flying) => {
    setFlying(all => all.filter(x => x.key !== f.key))
    setHeld(all => {
      const slots = [...(all[f.space] ?? [null, null, null])]
      slots[f.slot] = f.card
      return { ...all, [f.space]: slots }
    })
  }

  // As the page has them, so that each grows close to where it is.
  const shown = [...now.spaces].sort((a, b) => a.name.localeCompare(b.name))
  return (
    <Animated.View
      entering={FadeIn.duration(250)}
      exiting={FadeOut.duration(200)}
      // Said once, by the line above.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ paddingHorizontal: PAGE, paddingBottom: 28 }}
    >
      {/* It moves until the first card leaves it: judging the first takes seconds. */}
      <Pile cards={now.pile} loose={!still && now.spaces.every(s => !s.count)} />
      <View style={styles.grid}>
        {shown.map((s, i) => {
          const had = s.id ? old.get(s.id) : undefined
          return (
            <Place key={s.name} name={s.name} i={i} spots={spots}>
              {at => (
                <Dealt
                  name={s.name}
                  count={(had?.count ?? 0) + s.count}
                  cards={[0, 1, 2].map(slot => held[s.name]?.[slot] ?? (had?.covers[slot] && asCard(had.covers[slot])))}
                  width={width}
                >
                  {flying
                    .filter(f => f.space === s.name)
                    .map(f => (
                      <Fly
                        key={f.key}
                        flight={f}
                        shape={pocketShape(width, true)}
                        from={{ x: wide / 2 - at.x, y: -PILE.room / 2 - at.y }}
                        still={still}
                        onLand={() => land(f)}
                      />
                    ))}
                </Dealt>
              )}
            </Place>
          )
        })}
      </View>
    </Animated.View>
  )
}

// Pops in, and knows where it is.
function Place({
  name,
  i,
  spots,
  children,
}: {
  name: string
  i: number
  spots: Spots
  children: (at: { x: number; y: number }) => ReactNode
}) {
  const [at, setAt] = useState({ x: 0, y: 0 })
  return (
    <Animated.View
      onLayout={e => setAt({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y })}
      entering={ZoomIn.delay(i * 55).duration(260)}
    >
      <View
        ref={view => {
          const all = spots.current
          if (view) all.set(name, view)
          return () => void all.delete(name)
        }}
      >
        {children(at)}
      </View>
    </Animated.View>
  )
}

function Dealt({ count, ...rest }: Omit<ComponentProps<typeof Pocket>, 'small'>) {
  return <Pocket small count={useClimb(count)} {...rest} />
}

/** The number on its way to where it is now: the server counts forty at a time. */
export function useClimb(to: number): number {
  const [n, setN] = useState(to)
  const at = useRef(to)
  useEffect(() => {
    const from = at.current
    const since = Date.now()
    const id = setInterval(() => {
      const part = Math.min(1, (Date.now() - since) / LOOK_MS)
      at.current = Math.round(from + (to - from) * part)
      setN(at.current)
      if (part === 1) clearInterval(id)
    }, 80)
    return () => clearInterval(id)
  }, [to])
  return n
}

const LEANS = [-7, 6, -3, 8, -5, 4, -2, 5]

function Pile({ cards, loose }: { cards: SortCard[]; loose: boolean }) {
  const clock = useSharedValue(0)
  const spread = useSharedValue(0)
  useEffect(() => {
    clock.set(withRepeat(withTiming(1, { duration: 2600, easing: Easing.linear }), -1))
  }, [clock])
  useEffect(() => {
    spread.set(withTiming(loose ? 1 : 0, { duration: 500 }))
  }, [loose, spread])
  return (
    <View style={{ height: PILE.room, alignItems: 'center', justifyContent: 'center' }}>
      {/* A picture on top, where there is one. */}
      {[...cards]
        .sort((a, b) => Number(!!a.thumb) - Number(!!b.thumb))
        .map((card, i) => (
          <Lying key={card.id} card={card} i={i} of={cards.length} clock={clock} spread={spread} />
        ))}
    </View>
  )
}

function Lying({
  card,
  i,
  of,
  clock,
  spread,
}: {
  card: SortCard
  i: number
  of: number
  clock: SharedValue<number>
  spread: SharedValue<number>
}) {
  const lean = LEANS[i % LEANS.length]
  const moved = useAnimatedStyle(() => {
    const sway = Math.sin((clock.get() + i / of) * 2 * Math.PI) * spread.get()
    return {
      transform: [{ translateX: sway * 46 }, { translateY: -Math.abs(sway) * 6 }, { rotateZ: `${lean + sway * 9}deg` }],
    }
  })
  return (
    <Animated.View style={[{ position: 'absolute' }, moved]}>
      <SaveCard card={card} width={PILE.width} height={PILE.height} />
    </Animated.View>
  )
}

// Drawn inside the pocket it goes to, which is what lets it slip in behind the
// front. It crosses the rows above on its way, and they were drawn before it.
function Fly({
  flight,
  shape,
  from,
  still,
  onLand,
}: {
  flight: Flying
  shape: Shape
  from: { x: number; y: number } // the middle of the pile, from the pocket's corner
  still: boolean
  onLand: () => void
}) {
  const slot = shape.slots[flight.slot]
  const way = useSharedValue(still ? 1 : 0)
  const seen = useSharedValue(0)
  // It is one flight, whatever is drawn again meanwhile.
  const land = useRef(onLand)
  land.current = onLand
  useEffect(() => {
    const landed = () => land.current()
    seen.set(withDelay(flight.after, withTiming(1, { duration: 90 })))
    way.set(
      withDelay(
        flight.after,
        withTiming(1, { duration: FLY_MS, easing: Easing.inOut(Easing.cubic) }, done => {
          if (done) scheduleOnRN(landed)
        }),
      ),
    )
  }, [flight.after, seen, way])
  const { width, height } = shape.card
  const x = from.x - (slot.x + width / 2)
  const y = from.y - (slot.y + height / 2)
  const grow = PILE.width / width
  const moved = useAnimatedStyle(() => {
    const left = 1 - way.get()
    const up = Math.sin(way.get() * Math.PI)
    return {
      opacity: seen.get(),
      transform: [
        { translateX: x * left },
        // Over its mouth, and down into it.
        { translateY: y * left - up * 34 },
        { rotateZ: `${slot.tilt + up * 14}deg` },
        { scale: 1 + (grow - 1) * left },
      ],
    }
  })
  return (
    <Animated.View style={[{ position: 'absolute', left: slot.x, top: slot.y }, moved]}>
      <SaveCard card={flight.card} width={width} height={height} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP, rowGap: 16 },
})
