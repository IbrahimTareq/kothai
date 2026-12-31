import type { Settings } from '@kothai/api'
import { relevantModels } from '@kothai/api/models'
import { useState } from 'react'
import { useWindowDimensions } from 'react-native'
import type { Role } from '../lib/ai'
import { BottomSheet } from './BottomSheet'
import { Button, Field, Row } from './controls'
import { Icon } from './Icon'
import { Text } from './Text'

// The model one job uses: any name, with the service's own list to pick from. An
// empty name turns the job off.
export function ModelSheet({
  cfg,
  role,
  title,
  open,
  onClose,
  onName,
}: {
  cfg: Settings
  role: Role
  title: string
  open: boolean
  onClose: () => void
  onName: (name: string) => void
}) {
  const { height } = useWindowDimensions()
  const now = cfg.models[role]
  const [name, setName] = useState(now)
  const [all, setAll] = useState(false)
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    if (open) {
      setName(now)
      setAll(false)
    }
  }
  const { matched, rest } = relevantModels(
    role,
    cfg.presets[role].map(o => o.key),
  )
  const typed = name.trim().toLowerCase()
  const pool = all ? [...matched, ...rest] : matched
  // The name it has now is not a search, or the list would open on that one alone.
  const shown = typed && name !== now ? pool.filter(id => id.toLowerCase().includes(typed)) : pool
  const pick = (id: string) => {
    onClose()
    if (id !== now) onName(id)
  }
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={height * 0.86}
      header={
        <>
          <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 12 }}>
            {title}
          </Text>
          <Field
            value={name}
            onChangeText={setName}
            placeholder="Name a model"
            accessibilityLabel={title}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => pick(name.trim())}
            style={{ marginBottom: 8 }}
          />
        </>
      }
      footer={
        <Button
          label={name.trim() || !now ? 'Use this model' : 'Turn off'}
          disabled={name.trim() === now}
          onPress={() => pick(name.trim())}
          style={{ marginTop: 14 }}
        />
      }
    >
      {shown.map((id, i) => (
        <Row
          key={id}
          first={!i}
          label={id}
          trailing={id === now ? <Icon name="check" size={16} /> : undefined}
          onPress={() => pick(id)}
        />
      ))}
      {rest.length && !all ? (
        <Row
          first={!shown.length}
          label={`Show ${rest.length} more this service has`}
          icon="down"
          onPress={() => setAll(true)}
        />
      ) : null}
      {pool.length ? null : (
        <Text variant="ui" tone="mute">
          It gave no list of models. Type the name
        </Text>
      )}
    </BottomSheet>
  )
}
