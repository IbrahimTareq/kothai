import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState, Linking, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appFetch, useAccount } from '../lib/account'
import { checkServer, updateLine } from '../lib/check'
import { PAGE, useColors } from '../theme'
import { Text } from './Text'

// Says that the app or the server is too old for the other. Connecting checks
// that once, but a store updates the app and a person the server long after.
export function UpdateLine() {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { at } = useAccount()
  const server = at?.server ?? ''
  const { data, refetch } = useQuery({
    // By server, so a switched phone never shows the old one's answer.
    queryKey: ['version', server],
    queryFn: () => checkServer(server, appFetch),
  })
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') refetch()
    })
    return () => sub.remove()
  }, [refetch])

  const line = data && updateLine(data)
  if (!line) return null
  return (
    // Every screen starts by leaving the status bar's height empty. Pulled up
    // by that much, they leave it under this line: left where they were, they
    // stood a second status bar's height below it.
    <View style={{ paddingTop: insets.top, marginBottom: -insets.top, zIndex: 1, backgroundColor: c.bg }}>
      <Pressable
        onPress={() => Linking.openURL(line.url)}
        accessibilityRole="link"
        style={({ pressed }) => ({
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: PAGE,
          paddingVertical: 8,
          backgroundColor: c.panel,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text variant="meta" style={{ textAlign: 'center' }}>
          {line.text}
        </Text>
      </Pressable>
    </View>
  )
}
