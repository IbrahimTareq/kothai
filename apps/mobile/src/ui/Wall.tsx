import { FlashList, type FlashListRef } from '@shopify/flash-list'
import type { ReactElement, Ref } from 'react'
import { ActivityIndicator, RefreshControl, useWindowDimensions, View } from 'react-native'
import type { Item } from '@kothai/api'
import type { useItems } from '../lib/data'
import { PAGE, useColors } from '../theme'
import { Card } from './Card'
import { Message } from './controls'
import { Skeleton } from './Skeleton'

const GAP = 10

// The two-column wall of saves, wherever it is: the library, a search, a space.
export function Wall({
  list,
  header,
  empty,
  bottom = 0,
  ref,
}: {
  list: ReturnType<typeof useItems>
  header: ReactElement
  empty: ReactElement
  /** What floats over its end. */
  bottom?: number
  ref?: Ref<FlashListRef<Item>>
}) {
  const c = useColors()
  const { width } = useWindowDimensions()
  const columns = Math.max(2, Math.floor(width / 220))
  const from = JSON.stringify(list.query)
  const failed = list.isError && !list.items.length
  return (
    <FlashList
      ref={ref}
      // The columns are fixed once laid out, so a turned tablet needs a new list.
      key={columns}
      masonry
      data={list.items}
      numColumns={columns}
      keyExtractor={i => i.id}
      renderItem={({ item }) => (
        <View style={{ paddingHorizontal: GAP / 2, paddingBottom: GAP }}>
          <Card item={item} list={from} />
        </View>
      )}
      contentContainerStyle={{ paddingHorizontal: PAGE - GAP / 2, paddingBottom: 24 + bottom }}
      ListHeaderComponent={<View style={{ marginHorizontal: GAP / 2 - PAGE }}>{header}</View>}
      ListEmptyComponent={
        failed ? (
          <Message
            title="Can't reach Kothai"
            body={list.error?.message}
            action={{ label: 'Try again', onPress: () => list.refetch() }}
          />
        ) : list.isPending || list.isPlaceholderData ? (
          <Loading columns={columns} />
        ) : (
          empty
        )
      }
      ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={c.mute} style={{ margin: 20 }} /> : null}
      onEndReachedThreshold={1.5}
      onEndReached={() => {
        if (list.hasNextPage && !list.isFetching) list.fetchNextPage()
      }}
      refreshControl={
        <RefreshControl
          refreshing={list.pulling}
          onRefresh={list.pull}
          tintColor={c.mute}
          colors={[c.ink]}
          progressBackgroundColor={c.raise}
        />
      }
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  )
}

const HEIGHTS = [210, 150, 170, 240, 190, 130]
function Loading({ columns }: { columns: number }) {
  return (
    <View accessible accessibilityLabel="Loading" style={{ flexDirection: 'row' }}>
      {Array.from({ length: columns }, (_, col) => (
        <View key={col} style={{ flex: 1, paddingHorizontal: GAP / 2, gap: GAP }}>
          {HEIGHTS.filter((_h, i) => i % 2 === col % 2).map(h => (
            <Skeleton key={h} height={h} />
          ))}
        </View>
      ))}
    </View>
  )
}
