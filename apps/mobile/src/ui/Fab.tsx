import { Pressable } from 'react-native'
import { haptics } from '../lib/haptics'
import { PAGE, useColors } from '../theme'
import { Icon } from './Icon'
import { useTabBarSpace } from './TabBar'

const SIZE = 56
/** What a list under it leaves at its end, past the bar, so its last card is clear of it. */
export const FAB_SPACE = SIZE + 16

// The one thing a tab adds, floating over its corner.
export function Fab({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useColors()
  const bar = useTabBarSpace()
  return (
    <Pressable
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        position: 'absolute',
        right: PAGE,
        bottom: bar + 16,
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c.accent,
        // The page's own colour: without an edge a black one was lost over a dark picture.
        borderWidth: 2,
        borderColor: c.bg,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <Icon name="add" size={24} color={c.onAccent} />
    </Pressable>
  )
}
