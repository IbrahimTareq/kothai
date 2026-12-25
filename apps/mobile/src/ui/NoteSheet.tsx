import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { TextInput, View } from 'react-native'
import { useVoice } from '../lib/useVoice'
import { fonts, radius, useColors, useDark } from '../theme'
import { BottomSheet } from './BottomSheet'
import { Round } from './controls'
import { Text } from './Text'
import { Wave } from './Wave'

// Your own words on a save, in the box every other thing is typed into
// (Composer). What is typed stays when the sheet is put away unsaved: a swipe
// down lost it.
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
  const c = useColors()
  const dark = useDark()
  const [draft, setDraft] = useState<string | null>(null) // null: as it was saved
  const text = draft ?? note
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  const changed = text.trim() !== note.trim()
  const voice = useVoice({ long: true, text, onText: setDraft, onProblem: setProblem })
  // Put away while listening: nobody means to be heard then.
  const { finish } = voice
  useEffect(() => {
    if (!open) finish()
  }, [open, finish])
  // Closed only once it is saved: it used to close first, and a note typed with
  // the server out of reach was gone.
  const save = async () => {
    voice.finish()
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
      <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.composer }}>
        <TextInput
          ref={field}
          value={text}
          onChangeText={setDraft}
          placeholder="What do you want to remember?"
          accessibilityLabel="Your note"
          placeholderTextColor={c.mute}
          selectionColor={c.ink}
          cursorColor={c.ink}
          keyboardAppearance={dark ? 'dark' : 'light'}
          maxFontSizeMultiplier={1.4}
          multiline
          style={{
            minHeight: 96,
            maxHeight: 240,
            paddingHorizontal: 18,
            paddingTop: 14,
            paddingBottom: 6,
            textAlignVertical: 'top',
            fontFamily: fonts.regular,
            fontSize: 16,
            lineHeight: 23,
            color: c.ink,
          }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, padding: 6 }}>
          {voice.listening ? (
            <>
              <Round quiet icon="close" label="Cancel" onPress={voice.cancel} />
              <Wave level={voice.level} />
              <Round quiet icon="stop" label="Stop listening" onPress={voice.stop} />
            </>
          ) : (
            <>
              <View style={{ flex: 1 }} />
              {voice.available ? <Round quiet icon="mic" label="Speak" onPress={voice.start} /> : null}
            </>
          )}
          <Round icon="check" label="Save note" disabled={!changed} busy={busy} onPress={save} />
        </View>
      </View>
      {problem ? (
        <Text tone="danger" accessibilityLiveRegion="polite" style={{ marginTop: 12 }}>
          {problem}
        </Text>
      ) : null}
    </BottomSheet>
  )
}
