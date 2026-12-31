import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PAGE, useColors } from '../theme'
import { Message, Row } from './controls'
import { Bar } from './Header'
import { Icon } from './Icon'

// One page of Settings: its rows, or why they did not come. `waits` is what it cannot
// be drawn without.
export function SettingsPage({
  title,
  waits,
  children,
}: {
  title: string
  waits?: { data: unknown; error: Error | null; refetch: () => void }
  children: ReactNode
}) {
  const insets = useSafeAreaInsets()
  return (
    <>
      <Bar title={title} />
      {!waits || waits.data !== undefined ? (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 28 }}
          showsVerticalScrollIndicator={false}
          // For the sheets a page opens, which are inside it though drawn over it: without
          // this it took the first tap on their buttons, only to put the keyboard away.
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : waits.error ? (
        <Message
          title={`Couldn't load ${title === 'AI' ? title : title.toLowerCase()}`}
          body={waits.error.message}
          action={{ label: 'Try again', onPress: waits.refetch }}
        />
      ) : null}
    </>
  )
}

// A row that goes somewhere, or opens a sheet.
export function More() {
  const c = useColors()
  return <Icon name="forward" size={16} color={c.mute} />
}

// A row that opens in place.
export function OpenRow({
  open,
  onToggle,
  children,
  ...row
}: Pick<Parameters<typeof Row>[0], 'label' | 'detail' | 'icon' | 'first'> & {
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const c = useColors()
  return (
    <View>
      <Row
        {...row}
        expanded={open}
        trailing={<Icon name={open ? 'up' : 'down'} size={16} color={c.mute} />}
        onPress={onToggle}
      />
      {/* In line with its label, so that it reads as part of it: an icon and its gap (Row). */}
      {open ? <View style={{ paddingLeft: 32, paddingBottom: 12, gap: 12 }}>{children}</View> : null}
    </View>
  )
}
