import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { PAGE, radius, useColors } from '../theme'
import { Text } from './Text'

// The foot of a save with something said in it: a chat kept to it. It looks like
// the composer it opens.
export function AskPill({ id, label, bottom }: { id: string; label: string; bottom: number }) {
  const c = useColors()
  return (
    <View style={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: bottom + 10, backgroundColor: c.bg }}>
      <Pressable
        onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new', item: id } })}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => ({
          minHeight: 48,
          justifyContent: 'center',
          paddingHorizontal: 18,
          borderRadius: radius.composer,
          borderWidth: 1,
          borderColor: c.line,
          backgroundColor: c.raise,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text variant="lead" tone="mute">
          {label}
        </Text>
      </Pressable>
    </View>
  )
}
