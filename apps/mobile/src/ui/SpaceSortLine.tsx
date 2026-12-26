// Under the Spaces title: what "Sort my saves" is doing or did, and the way back.
import { sortLine } from '@kothai/api/spaces'
import { View } from 'react-native'
import type { useSpaceSort } from '../lib/useSpaceSort'
import { PAGE } from '../theme'
import { Chip } from './controls'
import { useClimb } from './Deal'
import { Text } from './Text'

export function SpaceSortLine({ sort, now, running, start, undo, dismiss }: ReturnType<typeof useSpaceSort>) {
  const done = useClimb(running ? (sort?.done ?? 0) : 0)
  if (!sort) return null
  // Chosen, and none judged yet: it is past choosing.
  const line = now?.spaces.length && !done ? 'Sorting your saves…' : sortLine({ ...sort, done })
  return (
    <View style={{ paddingHorizontal: PAGE, paddingBottom: 20, gap: 12 }}>
      {/* A fixed label while it runs, or every count on the way was read out. */}
      <Text
        tone="mute"
        accessibilityLiveRegion="polite"
        accessibilityLabel={running ? 'Sorting your saves into spaces' : undefined}
      >
        {running ? line : sortLine(sort)}
      </Text>
      {running ? null : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {sort.undo ? <Chip label="Undo" onPress={undo.isPending ? undefined : () => undo.mutate()} /> : null}
          {sort.state === 'failed' ? <Chip label="Try again" onPress={() => start.mutate()} /> : null}
          <Chip label="Dismiss" onPress={dismiss} />
        </View>
      )}
    </View>
  )
}
