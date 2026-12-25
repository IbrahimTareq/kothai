import type { FlashListRef } from '@shopify/flash-list'
import type { Item } from '@kothai/api'
import { useScrollToTop } from 'expo-router/react-navigation'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useItems } from '../../lib/data'
import { filterIcon, filters, type Filter } from '../../lib/source'
import { PAGE, useColors } from '../../theme'
import { AddSheet } from '../../ui/AddSheet'
import { Chip, Field, IconButton, Message } from '../../ui/controls'
import { Fab, FAB_SPACE } from '../../ui/Fab'
import { FadeScrollRow } from '../../ui/FadeScrollRow'
import { Title } from '../../ui/Header'
import { useTabBarSpace } from '../../ui/TabBar'
import { Wall } from '../../ui/Wall'

export default function Everything() {
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>()
  const [filtering, setFiltering] = useState(false) // its choices in sight
  const c = useColors()
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 250)
    return () => clearTimeout(id)
  }, [typed])
  // Absent, not empty: the query is the cache's key.
  const list = useItems({
    ...(q ? { q } : {}),
    ...(filter?.type ? { type: filter.type } : {}),
    ...(filter?.source ? { source: filter.source } : {}),
  })
  const bottom = useTabBarSpace()
  const wall = useRef<FlashListRef<Item>>(null)
  useScrollToTop(wall) // its tab, pressed while it is open
  const chips = useDeferredValue(filters(list.first?.facets ?? { types: {}, sources: {} }, filter))
  const pick = (f?: Filter) => {
    wall.current?.scrollToOffset({ offset: 0, animated: false })
    setFilter(f)
  }

  return (
    <>
      <Wall
        ref={wall}
        list={list}
        bottom={bottom + FAB_SPACE}
        header={
          <>
            <Title count={list.first?.total}>Everything</Title>
            <View style={{ paddingHorizontal: PAGE, paddingBottom: filtering ? 0 : 14 }}>
              <Field
                value={typed}
                onChangeText={setTyped}
                placeholder="Search"
                accessibilityLabel="Search everything"
                returnKeyType="search"
                clearButtonMode="while-editing"
                autoCapitalize="none"
                autoCorrect={false}
                style={{ paddingRight: 48 }}
              />
              <View style={{ position: 'absolute', top: 2, right: PAGE + 2 }}>
                <IconButton
                  icon="filter"
                  size={20}
                  // Put away, it still says that not everything is shown.
                  color={filtering || filter ? c.ink : c.mute}
                  label={filter ? `Filters, ${filter.label}` : 'Filters'}
                  expanded={filtering}
                  onPress={() => setFiltering(!filtering)}
                />
                {filter ? (
                  <View pointerEvents="none" style={[styles.on, { backgroundColor: c.ink, borderColor: c.raise }]} />
                ) : null}
              </View>
            </View>
            {filtering ? (
              <FadeScrollRow
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE, paddingVertical: 14 }}
              >
                <Chip label="All" on={!filter} onPress={() => pick()} />
                {chips.map(f => (
                  <Chip
                    key={f.label}
                    label={f.label}
                    icon={filterIcon(f)}
                    on={f.label === filter?.label}
                    onPress={() => pick(f.label === filter?.label ? undefined : f)}
                  />
                ))}
              </FadeScrollRow>
            ) : null}
          </>
        }
        empty={
          q || filter ? (
            <Message title="Nothing found" body={q ? `Nothing here matches “${q}”` : undefined} />
          ) : (
            <Message
              title="Nothing saved yet"
              body="Share something to Kothai from any app, or tap + to add a link, a note or a photo"
            />
          )
        }
      />
      <Fab label="Save something" onPress={() => setAdding(true)} />
      <AddSheet open={adding} onClose={() => setAdding(false)} />
    </>
  )
}

const styles = StyleSheet.create({
  on: { position: 'absolute', top: 9, right: 9, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
})
