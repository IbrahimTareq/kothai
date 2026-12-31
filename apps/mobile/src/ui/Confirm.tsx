import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { haptics } from '../lib/haptics'
import { BottomSheet } from './BottomSheet'
import { Row } from './controls'
import { Text } from './Text'

interface Question {
  title: string
  body?: string
  confirm: string
  onConfirm: () => void
  onCancel?: () => void // for one that has something to put away
}
const Ask = createContext<(q: Question) => void>(() => {})
export const useConfirm = () => useContext(Ask)

// Asks before something that cannot be undone, in the app's own sheet.
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [q, setQ] = useState<Question | null>(null)
  const [open, setOpen] = useState(false)
  const ask = useCallback((next: Question) => {
    haptics.select()
    setQ(next)
    setOpen(true)
  }, [])
  const cancel = () => {
    setOpen(false)
    q?.onCancel?.()
  }
  return (
    <Ask.Provider value={ask}>
      {children}
      <BottomSheet visible={open} onClose={cancel} bottomInset={12}>
        {q ? (
          <>
            <Text variant="title" accessibilityRole="header" style={{ marginTop: 20 }}>
              {q.title}
            </Text>
            {q.body ? (
              <Text variant="ui" tone="mute" style={{ marginTop: 6 }}>
                {q.body}
              </Text>
            ) : null}
            <View style={{ height: 12 }} />
            <Row
              first
              danger
              label={q.confirm}
              onPress={() => {
                setOpen(false)
                q.onConfirm()
              }}
            />
            <Row label="Cancel" onPress={cancel} />
          </>
        ) : null}
      </BottomSheet>
    </Ask.Provider>
  )
}
