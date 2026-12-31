import { useWindowDimensions } from 'react-native'
import { BottomSheet } from './BottomSheet'
import { Row } from './controls'
import { Icon } from './Icon'
import { Text } from './Text'

export interface Pick {
  title: string
  options: { label: string; on: boolean; pick: () => void }[]
}

// One of many, on a sheet. `pick` stays while it slides away.
export function PickSheet({ open, pick, onClose }: { open: boolean; pick: Pick | null; onClose: () => void }) {
  const { height } = useWindowDimensions()
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={height * 0.7}
      header={
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 8 }}>
          {pick?.title}
        </Text>
      }
    >
      {pick?.options.map((o, i) => (
        <Row
          key={o.label}
          first={!i}
          label={o.label}
          trailing={o.on ? <Icon name="check" size={16} /> : undefined}
          onPress={() => {
            onClose()
            if (!o.on) o.pick()
          }}
        />
      ))}
    </BottomSheet>
  )
}
