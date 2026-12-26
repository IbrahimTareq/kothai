// Under the Spaces title: what "Sort my saves" is doing or did, and the way back.
import { sortLine } from '@kothai/api/spaces'
import { View } from 'react-native'
import type { useSpaceSort } from '../lib/useSpaceSort'
import { PAGE } from '../theme'
import { Chip } from './controls'
import { Text } from './Text'

export function SpaceSortLine({ sort, running, start, undo, dismiss }: ReturnType<typeof useSpaceSort>) {
  if (!sort) return null
  return (
    <View style={{ paddingHorizontal: PAGE, paddingBottom: 20, gap: 12 }}>
      <Text tone="mute" accessibilityLiveRegion="polite">
        {sortLine(sort)}
      </Text>
      {running ? null : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {sort.state === 'done' && sort.spaces.length ? (
            <Chip label="Undo" onPress={undo.isPending ? undefined : () => undo.mutate()} />
          ) : null}
          {sort.state === 'failed' ? <Chip label="Try again" onPress={() => start.mutate()} /> : null}
          <Chip label="Dismiss" onPress={dismiss} />
        </View>
      )}
    </View>
  )
}
