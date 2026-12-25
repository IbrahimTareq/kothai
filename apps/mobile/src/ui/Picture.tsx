import { Image } from 'expo-image'
import { useState } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { useAccount } from '../lib/account'
import { pictureSource } from '../lib/picture'
import { useColors } from '../theme'

// A picture stored on the server, holding its shape before it loads. Without a
// known shape it takes the picture's own once that arrives.
export function Picture({
  path,
  ratio,
  fit = 'cover',
  alt,
  style,
}: {
  path: string | null | undefined
  ratio?: number | null
  fit?: 'cover' | 'contain'
  alt?: string
  style?: StyleProp<ViewStyle>
}) {
  const c = useColors()
  const { at } = useAccount()
  // Whose shape it is: grid cells are reused, and the last card's stayed on the next.
  const [own, setOwn] = useState<{ path: typeof path; ratio: number }>()
  return (
    <View
      style={[
        {
          width: '100%',
          aspectRatio: ratio ?? (own?.path === path ? own?.ratio : undefined) ?? 1,
          backgroundColor: c.panel,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <Image
        source={at ? pictureSource(at, path) : undefined}
        style={{ flex: 1 }}
        contentFit={fit}
        transition={150}
        // Grid cells are reused: without a key the last card's picture shows
        // in this one until its own arrives.
        recyclingKey={path ?? undefined}
        onLoad={ratio ? undefined : e => setOwn({ path, ratio: e.source.width / Math.max(1, e.source.height) })}
        accessible={!!alt}
        accessibilityLabel={alt}
      />
    </View>
  )
}
