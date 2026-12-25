import { useEffect, useState } from 'react'
import { View } from 'react-native'
import Animated, { FadeInDown, FadeOut, useSharedValue, withTiming } from 'react-native-reanimated'
import { type Drain, drainOf, drainWords, isBig, share } from '../lib/drain'
import { haptics } from '../lib/haptics'
import { PAGE } from '../theme'
import { Loop } from './Loop'
import { Text } from './Text'

const STAYS = 5000 // once it is done

// A big import being read, over the wall it is filling: how far it is, drawn as the
// mark's loop, and how long is left. Closed, it says so and goes.
export function Importing({ pending }: { pending: number | undefined }) {
  const [drain, setDrain] = useState<Drain | null>(null)
  // The count comes with the list, every few seconds, and not at all between two.
  const [seen, setSeen] = useState<number>()
  if (pending !== undefined && pending !== seen) {
    setSeen(pending)
    setDrain(drainOf(drain, pending, Date.now()))
  }
  const big = isBig(drain)
  const done = big && !drain.left
  const drawn = useSharedValue(0)
  const part = big ? share(drain) : 0
  useEffect(() => {
    // From a sliver on, or for the first hundred there was nothing to see.
    drawn.set(withTiming(0.2 + part * 0.8, { duration: 900 }))
  }, [part, drawn])
  useEffect(() => {
    if (!done) return
    haptics.success()
    const id = setTimeout(() => setDrain(null), STAYS)
    return () => clearTimeout(id)
  }, [done])
  if (!big) return null
  const { title, detail } = drainWords(drain, Date.now())
  return (
    <Animated.View
      entering={FadeInDown.duration(300)}
      exiting={FadeOut.duration(250)}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${title}. ${detail}`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(part * 100) }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: PAGE, paddingBottom: 18 }}
    >
      <Loop drawn={drawn} size={52} pen={3} track />
      <View style={{ flex: 1 }}>
        <Text variant="ui">{title}</Text>
        <Text variant="meta" tone="mute">
          {detail}
        </Text>
      </View>
    </Animated.View>
  )
}
