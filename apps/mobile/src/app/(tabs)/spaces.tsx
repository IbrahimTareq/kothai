import { useState } from 'react'
import { RefreshControl, ScrollView } from 'react-native'
import { useSpaces } from '../../lib/data'
import { childrenOf } from '../../lib/spaces'
import { useColors } from '../../theme'
import { Message } from '../../ui/controls'
import { Fab, FAB_SPACE } from '../../ui/Fab'
import { Title } from '../../ui/Header'
import { NewSpace, SpaceTiles } from '../../ui/Spaces'
import { useTabBarSpace } from '../../ui/TabBar'

export default function Spaces() {
  const c = useColors()
  const bottom = useTabBarSpace()
  const spaces = useSpaces()
  const [adding, setAdding] = useState(false)
  const [pulling, setPulling] = useState(false)
  const top = childrenOf(spaces.data ?? [])
  return (
    <>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 24 + bottom + FAB_SPACE }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={async () => {
              setPulling(true)
              await spaces.refetch()
              setPulling(false)
            }}
            tintColor={c.mute}
            colors={[c.ink]}
            progressBackgroundColor={c.raise}
          />
        }
      >
        <Title>Spaces</Title>
        {spaces.isError && !spaces.data ? (
          <Message
            title="Can't reach Kothai"
            body={spaces.error.message}
            action={{ label: 'Try again', onPress: () => spaces.refetch() }}
          />
        ) : spaces.data && !top.length ? (
          <Message
            title="No spaces yet"
            body="A space gathers saves about one thing"
            action={{ label: 'New space', onPress: () => setAdding(true) }}
          />
        ) : (
          <SpaceTiles spaces={spaces.data && top} />
        )}
      </ScrollView>
      <Fab label="New space" onPress={() => setAdding(true)} />
      <NewSpace open={adding} onClose={() => setAdding(false)} />
    </>
  )
}
