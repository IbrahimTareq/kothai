// Under what an answer says it filed: the way to where it went, and back.
import type { Did } from '@kothai/api'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { Button } from './controls'
import { Text } from './Text'

export function DidLine({
  did,
  undone,
  undo,
}: {
  did: Did
  undone: boolean // since it was read
  undo: (id: string) => Promise<void>
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  if (undone || did.undone)
    return (
      <Text variant="meta" tone="mute" accessibilityLiveRegion="polite">
        Undone
      </Text>
    )
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {did.spaces.map(s => (
        <Button
          key={s.id}
          tone="line"
          label={`Open ${s.name}`}
          onPress={() => router.push({ pathname: '/space/[id]', params: { id: s.id } })}
        />
      ))}
      <Button
        tone="line"
        label={state === 'failed' ? 'Couldn’t undo. Try again' : 'Undo'}
        busy={state === 'busy'}
        onPress={() => {
          setState('busy')
          undo(did.id).then(
            () => setState('idle'),
            () => setState('failed'),
          )
        }}
      />
    </View>
  )
}
