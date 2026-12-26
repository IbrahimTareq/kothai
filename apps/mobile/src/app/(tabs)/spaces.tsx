import { useState } from 'react'
import { RefreshControl, ScrollView } from 'react-native'
import { useSpaces } from '../../lib/data'
import { childrenOf } from '../../lib/spaces'
import { useSpaceSort } from '../../lib/useSpaceSort'
import { useColors } from '../../theme'
import { Message, TextButton } from '../../ui/controls'
import { Fab, FAB_SPACE } from '../../ui/Fab'
import { Title } from '../../ui/Header'
import { NewSpace, SpaceTiles } from '../../ui/Spaces'
import { SpaceSortLine } from '../../ui/SpaceSortLine'
import { useTabBarSpace } from '../../ui/TabBar'

export default function Spaces() {
  const c = useColors()
  const bottom = useTabBarSpace()
  const spaces = useSpaces()
  const sorting = useSpaceSort()
  const [adding, setAdding] = useState(false)
  const [pulling, setPulling] = useState(false)
  const top = childrenOf(spaces.data ?? [])
  const sort = () => sorting.start.mutate()
  const idle = !sorting.running && !sorting.start.isPending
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
        {/* Empty, the message under it offers the same. */}
        <Title action={top.length && idle ? <TextButton label="Sort my saves" onPress={sort} /> : null}>Spaces</Title>
        <SpaceSortLine {...sorting} />
        {spaces.isError && !spaces.data ? (
          <Message
            title="Can't reach Kothai"
            body={spaces.error.message}
            action={{ label: 'Try again', onPress: () => spaces.refetch() }}
          />
        ) : spaces.data && !top.length ? (
          <Message
            title="No spaces yet"
            body="Kothai can sort your saves into spaces for you. Or make one yourself with the plus."
            action={idle ? { label: 'Sort my saves', onPress: sort } : undefined}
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
