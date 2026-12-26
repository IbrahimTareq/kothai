import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useItems, useSpaceActions, useSpaces } from '../../lib/data'
import { childrenOf, spacePath } from '../../lib/spaces'
import { PAGE } from '../../theme'
import { Chip, IconButton, Message } from '../../ui/controls'
import { FadeScrollRow } from '../../ui/FadeScrollRow'
import { Bar } from '../../ui/Header'
import { NewSpace } from '../../ui/Spaces'
import { Text } from '../../ui/Text'
import { Wall } from '../../ui/Wall'

export default function SpaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const spaces = useSpaces().data ?? []
  const space = spaces.find(s => s.id === id)
  const inside = childrenOf(spaces, id)
  const above = spacePath(spaces, id).slice(0, -1)
  const list = useItems({ space: id })
  const { auto } = useSpaceActions()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Bar title={above.map(s => s.name).join(' / ')}>
        <IconButton icon="add" label="New space in here" onPress={() => setAdding(true)} />
      </Bar>
      <Wall
        list={list}
        header={
          <View style={{ paddingTop: 12, paddingBottom: 16 }}>
            <View style={{ paddingHorizontal: PAGE, gap: 8 }}>
              <Text variant="display" accessibilityRole="header">
                {space?.name}
              </Text>
              {space?.description ? <Text tone="mute">{space.description}</Text> : null}
              {space ? (
                <Text variant="label" tone="mute">
                  {space.count} saved
                </Text>
              ) : null}
              {space ? (
                <View style={{ flexDirection: 'row', paddingTop: 4 }}>
                  <Chip
                    label="Kothai adds to this"
                    icon={space.auto ? 'check' : undefined}
                    on={space.auto}
                    onPress={() => auto.mutate({ space: space.id, auto: !space.auto })}
                  />
                </View>
              ) : null}
            </View>
            {inside.length ? (
              <FadeScrollRow
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE, paddingTop: 16 }}
              >
                {inside.map(s => (
                  <Chip
                    key={s.id}
                    label={s.name}
                    onPress={() => router.push({ pathname: '/space/[id]', params: { id: s.id } })}
                  />
                ))}
              </FadeScrollRow>
            ) : null}
          </View>
        }
        empty={<Message title="Nothing here yet" body="Open something you saved and tap Spaces to add it" />}
      />
      <NewSpace open={adding} parentId={id} onClose={() => setAdding(false)} />
    </>
  )
}
