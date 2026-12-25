import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { useCallback, useEffect, useState, type ReactElement, type Ref } from 'react'
import { ActivityIndicator, BackHandler, RefreshControl, useWindowDimensions, View } from 'react-native'
import type { Item } from '@kothai/api'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { useItems } from '../lib/data'
import { toggle } from '../lib/pick'
import { PAGE, useColors } from '../theme'
import { Card } from './Card'
import { Message } from './controls'
import { PickBar } from './PickBar'
import { Section } from './Reading'
import { Skeleton } from './Skeleton'

const GAP = 10

// The two-column wall of saves, wherever it is: the library, a search, a space.
// Under a search, what is only similar in meaning follows the exact matches.
export function Wall({
  list,
  header,
  empty,
  bottom = 0,
  bar,
  onPicking,
  ref,
}: {
  list: ReturnType<typeof useItems>
  header: ReactElement
  empty: ReactElement
  /** What floats over its end. */
  bottom?: number
  /** What lies along the foot of the screen, for the bar of picked cards to clear. */
  bar?: number
  onPicking?: (on: boolean) => void
  ref?: Ref<FlashListRef<Item>>
}) {
  const c = useColors()
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const columns = Math.max(2, Math.floor(width / 220))
  const from = JSON.stringify(list.query)
  const failed = list.isError && !list.items.length

  // The cards held down or tapped since; null while there are none. A set of its
  // own for each list: another search or filter shows other cards.
  const [held, setHeld] = useState<{ from: string; ids: ReadonlySet<string> } | null>(null)
  const picked = held?.from === from ? held.ids : null
  const pick = useCallback(
    (id: string) =>
      setHeld(was => {
        const ids = toggle(was?.from === from ? was.ids : null, id)
        return ids && { from, ids }
      }),
    [from],
  )
  const picking = !!picked
  useEffect(() => {
    onPicking?.(picking)
    if (!picking) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setHeld(null)
      return true
    })
    return () => back.remove()
    // `onPicking` is new each render.
  }, [picking])
  return (
    <>
      <FlashList
        ref={ref}
        // The columns are fixed once laid out, so a turned tablet needs a new list.
        key={columns}
        masonry
        data={list.items}
        extraData={picked}
        numColumns={columns}
        keyExtractor={i => i.id}
        renderItem={({ item }) => (
          <View style={{ paddingHorizontal: GAP / 2, paddingBottom: GAP }}>
            <Card item={item} list={from} picked={picked?.has(item.id)} onPick={pick} />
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
          ) : list.similar.length ? null : list.isPending || list.isPlaceholderData || list.similarPending ? (
            // Nothing exact may still be something similar: no "Nothing found" until it has answered.
            <Loading columns={columns} />
          ) : (
            empty
          )
        }
        ListFooterComponent={
          list.isFetchingNextPage ? (
            <ActivityIndicator color={c.mute} style={{ margin: 20 }} />
          ) : list.similar.length ? (
            <Similar
              items={list.similar}
              columns={columns}
              from={from}
              under={list.items.length > 0}
              picked={picked}
              onPick={pick}
            />
          ) : null
        }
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
      {picked ? (
        <PickBar
          picked={picked}
          bottom={bar ?? insets.bottom}
          onDone={left => setHeld(left?.length ? { from, ids: new Set(left) } : null)}
        />
      ) : null}
    </>
  )
}

// A search's few similar saves, drawn whole: not enough to need a list of their own.
function Similar({
  items,
  columns,
  from,
  under,
  picked,
  onPick,
}: {
  items: Item[]
  columns: number
  from: string
  under: boolean
  picked: ReadonlySet<string> | null
  onPick: (id: string) => void
}) {
  return (
    <View style={{ paddingTop: under ? 30 : 0, paddingHorizontal: GAP / 2 }}>
      <Section title="Similar in meaning">
        <View style={{ flexDirection: 'row', marginHorizontal: -GAP / 2 }}>
          {Array.from({ length: columns }, (_, col) => (
            <View key={col} style={{ flex: 1, paddingHorizontal: GAP / 2, gap: GAP }}>
              {items
                .filter((_i, i) => i % columns === col)
                .map(item => (
                  <Card key={item.id} item={item} list={from} picked={picked?.has(item.id)} onPick={onPick} />
                ))}
            </View>
          ))}
        </View>
      </Section>
    </View>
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
