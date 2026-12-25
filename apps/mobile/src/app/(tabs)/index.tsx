import type { FlashListRef } from '@shopify/flash-list'
import type { Item } from '@kothai/api'
import { useScrollToTop } from 'expo-router/react-navigation'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useItems } from '../../lib/data'
import { chosen, type Filters, NONE, toQuery } from '../../lib/filters'
import { PAGE, useColors } from '../../theme'
import { AddSheet } from '../../ui/AddSheet'
import { Chip, Field, IconButton, Message } from '../../ui/controls'
import { Fab, FAB_SPACE } from '../../ui/Fab'
import { FadeScrollRow } from '../../ui/FadeScrollRow'
import { FilterSheet } from '../../ui/FilterSheet'
import { Importing } from '../../ui/Importing'
import { Title } from '../../ui/Header'
import { useTabBarSpace } from '../../ui/TabBar'
import { Wall } from '../../ui/Wall'

export default function Everything() {
  const [adding, setAdding] = useState(false)
  const [picking, setPicking] = useState(false)
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState(NONE)
  const on = chosen(filters)
  const [filtering, setFiltering] = useState(false)
  const c = useColors()
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 250)
    return () => clearTimeout(id)
  }, [typed])
  // Absent, not empty: the query is the cache's key.
  const list = useItems({
    ...(q ? { q } : {}),
    ...toQuery(filters),
  })
  const bottom = useTabBarSpace()
  const wall = useRef<FlashListRef<Item>>(null)
  useScrollToTop(wall) // its tab, pressed while it is open
  const narrow = (f: Filters) => {
    wall.current?.scrollToOffset({ offset: 0, animated: false })
    setFilters(f)
  }

  return (
    <>
      <Wall
        ref={wall}
        list={list}
        bottom={bottom + FAB_SPACE}
        bar={bottom}
        onPicking={setPicking}
        header={
          <>
            <Title count={list.first?.total}>Everything</Title>
            <View style={{ paddingHorizontal: PAGE, paddingBottom: on.length ? 0 : 14 }}>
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
                  color={on.length ? c.ink : c.mute}
                  label={on.length ? `Filter, ${on.length} on` : 'Filter'}
                  onPress={() => setFiltering(true)}
                />
                {on.length ? (
                  <View pointerEvents="none" style={[styles.on, { backgroundColor: c.ink, borderColor: c.raise }]} />
                ) : null}
              </View>
            </View>
            {on.length ? (
              <FadeScrollRow
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE, paddingVertical: 14 }}
              >
                {on.map(o => (
                  <Chip key={o.label} on removes label={o.label} icon={o.icon} onPress={() => narrow(o.without)} />
                ))}
                {on.length > 1 ? <Chip label="Clear" onPress={() => narrow(NONE)} /> : null}
              </FadeScrollRow>
            ) : null}
            {/* Hidden and not taken down under a search: it is counting. */}
            <View style={q || on.length ? { display: 'none' } : undefined}>
              <Importing pending={list.isPlaceholderData ? undefined : list.first?.pending} />
            </View>
          </>
        }
        empty={
          q || on.length ? (
            <Message title="Nothing found" body={q ? `Nothing here matches “${q}”` : undefined} />
          ) : (
            <Message
              title="Nothing saved yet"
              body="Share something to Kothai from any app, or tap + to add a link, a note or a photo"
            />
          )
        }
      />
      {picking ? null : <Fab label="Save something" onPress={() => setAdding(true)} />}
      <FilterSheet
        open={filtering}
        value={filters}
        within={q ? { q } : {}}
        onClose={() => setFiltering(false)}
        onShow={f => {
          setFiltering(false)
          narrow(f)
        }}
      />
      <AddSheet open={adding} onClose={() => setAdding(false)} />
    </>
  )
}

const styles = StyleSheet.create({
  on: { position: 'absolute', top: 9, right: 9, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
})
