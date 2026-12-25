import { useRef, useState, type ComponentRef } from 'react'
import type { TextInput } from 'react-native'
import { BottomSheet } from './BottomSheet'
import { Text } from './Text'
import { WriteBox } from './WriteBox'

// Your own words on a save, in the box every other thing is typed into. What is
// typed stays when the sheet is put away unsaved: a swipe down lost it.
export function NoteSheet({
  open,
  note,
  onSave,
  onClose,
}: {
  open: boolean
  note: string
  onSave: (note: string) => Promise<unknown>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null) // null: as it was saved
  const text = draft ?? note
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  // Closed only once it is saved: it used to close first, and a note typed with
  // the server out of reach was gone.
  const save = async () => {
    setBusy(true)
    setProblem('')
    try {
      await onSave(text.trim())
      setDraft(null)
      onClose()
    } catch (e) {
      setProblem(`Not saved. ${e instanceof Error ? e.message : ''}`)
    }
    setBusy(false)
  }
  return (
    <BottomSheet visible={open} onClose={onClose} onShown={() => field.current?.focus()}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 16 }}>
        Your note
      </Text>
      <WriteBox
        open={open}
        text={text}
        onText={setDraft}
        onProblem={setProblem}
        label="Your note"
        placeholder="What do you want to remember?"
        field={field}
        button={{ icon: 'check', label: 'Save note', disabled: text.trim() === note.trim(), busy, onPress: save }}
      />
      {problem ? (
        <Text tone="danger" accessibilityLiveRegion="polite" style={{ marginTop: 12 }}>
          {problem}
        </Text>
      ) : null}
    </BottomSheet>
  )
}
