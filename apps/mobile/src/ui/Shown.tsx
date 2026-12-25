// Saves shown as an answer ("show me cricut videos"): the library's own cards,
// and the search that finds the rest of them.
import type { Item, Shown } from '@kothai/api'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { twoColumns } from '../lib/sources'
import { useColors } from '../theme'
import { Card } from './Card'
import { Icon } from './Icon'
import { Text } from './Text'

const GAP = 10 // as in Wall

export function ShownSaves({ items, all }: { items: Item[]; all: Shown['all'] }) {
  const c = useColors()
  // A swipe in an opened one goes to the next of these.
  const list = JSON.stringify({ ids: items.map(i => i.id) })
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', gap: GAP }}>
        {twoColumns(items).map((column, i) => (
          <View key={i} style={{ flex: 1, gap: GAP }}>
            {column.map(item => (
              <Card key={item.id} item={item} list={list} />
            ))}
          </View>
        ))}
      </View>
      {all ? (
        <Pressable
          onPress={() => router.push({ pathname: '/search', params: { q: all.q } })}
          hitSlop={10}
          accessibilityRole="button"
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text variant="ui" tone="mute">
            {`See all ${all.total}`}
          </Text>
          <Icon name="forward" size={14} color={c.mute} />
        </Pressable>
      ) : null}
    </View>
  )
}
