// Saves shown as an answer ("show me cricut videos"): the library's own cards,
// and the search that finds the rest of them.
import type { Item, Shown } from '@kothai/api'
import { router } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'
import { sourceLabel } from '../lib/source'
import { twoColumns } from '../lib/sources'
import { radius, useColors } from '../theme'
import { Card, markOf } from './Card'
import { Icon } from './Icon'
import { Picture } from './Picture'
import { Text } from './Text'

const GAP = 10 // as in Wall

export function ShownSaves({ items, all }: { items: Item[]; all: Shown['all'] }) {
  const c = useColors()
  // A swipe in an opened one goes to the next of these.
  const list = JSON.stringify({ ids: items.map(i => i.id) })
  if (items.length === 1) return <One item={items[0]} />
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

// The one save that was asked for, with its gist beside its picture: as a tile
// of the wall it was half a row with nothing next to it.
function One({ item }: { item: Item }) {
  const c = useColors()
  const source = sourceLabel(item)
  const picture = item.thumb ?? (item.type === 'image' ? item.file : null)
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/item/[id]', params: { id: item.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${item.title || source}, ${source}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        borderRadius: radius.tile,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.line2,
        backgroundColor: c.raise,
        overflow: 'hidden',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {picture ? (
        <View style={{ width: '42%', justifyContent: 'center' }}>
          <Picture path={picture} ratio={Math.max(item.thumbRatio ?? 3 / 4, 0.6)} />
          {item.type === 'video' ? (
            <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
              <View style={styles.play}>
                <Icon name="play" size={18} color="#fff" />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={{ flex: 1, justifyContent: 'center', gap: 8, padding: 14 }}>
        {picture ? null : <Icon name={markOf(item)} size={18} color={c.mute} />}
        <Text variant="lead" numberOfLines={4}>
          {item.title || source}
        </Text>
        {item.summary ? (
          <Text variant="meta" tone="dim" numberOfLines={5}>
            {item.summary}
          </Text>
        ) : null}
        <Text variant="meta" tone="mute" numberOfLines={1}>
          {source}
        </Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  play: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
})
