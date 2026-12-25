import type { FlashListRef } from '@shopify/flash-list'
import type { Item } from '@kothai/api'
import { router } from 'expo-router'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useHasPiles, useItems } from '../../lib/data'
import { filters, type Filter } from '../../lib/source'
import { PAGE } from '../../theme'
import { BringBack } from '../../ui/BringBack'
import { Chip, Field, IconButton, Message } from '../../ui/controls'
import { FadeScrollRow } from '../../ui/FadeScrollRow'
import { Title } from '../../ui/Header'
import { useTabBarSpace } from '../../ui/TabBar'
import { Wall } from '../../ui/Wall'

export default function Everything() {
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>()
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
  const piles = useHasPiles(list.isSuccess)
  const bottom = useTabBarSpace()
  const wall = useRef<FlashListRef<Item>>(null)
  const chips = useDeferredValue(filters(list.first?.facets ?? { types: {}, sources: {} }, filter))
  const pick = (f?: Filter) => {
    wall.current?.scrollToOffset({ offset: 0, animated: false })
    setFilter(f)
  }

  return (
    <Wall
      ref={wall}
      list={list}
      bottom={bottom}
      header={
        <>
          <Title
            count={list.first?.total}
            action={
              piles ? <IconButton icon="declutter" label="Declutter" onPress={() => router.push('/declutter')} /> : null
            }
          >
            Everything
          </Title>
          <View style={{ paddingHorizontal: PAGE }}>
            <Field
              value={typed}
              onChangeText={setTyped}
              placeholder="Search"
              accessibilityLabel="Search everything"
              returnKeyType="search"
              clearButtonMode="while-editing"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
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
                on={f.label === filter?.label}
                onPress={() => pick(f.label === filter?.label ? undefined : f)}
              />
            ))}
          </FadeScrollRow>
          {q || filter ? null : <BringBack loaded={list.isSuccess} />}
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
  )
}
