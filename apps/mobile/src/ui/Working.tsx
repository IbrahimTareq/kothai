import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { LoopTurning } from './Loop'
import { Text } from './Text'

// That something more is on its way to a card, and what. A carousel's pictures came
// fifteen seconds after it was opened, and nothing had said that they would.
export function Working({ on }: { on: string }) {
  return (
    <Animated.View
      entering={FadeIn.duration(250)}
      exiting={FadeOut.duration(200)}
      layout={LinearTransition}
      accessible
      accessibilityLiveRegion="polite"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 }}
    >
      <LoopTurning />
      <Text variant="ui" tone="mute">
        {on}
      </Text>
    </Animated.View>
  )
}
