import { useEffect, type ComponentRef, type ReactNode, type Ref } from 'react'
import { TextInput, View } from 'react-native'
import { useVoice } from '../lib/useVoice'
import { fonts, radius, useColors, useDark } from '../theme'
import { Round } from './controls'
import type { IconName } from './Icon'
import { Wave } from './Wave'

// The box of a sheet that is written or spoken into: the composer's, taller, with
// its buttons along the foot.
export function WriteBox({
  open,
  text,
  onText,
  onProblem,
  label,
  placeholder,
  field,
  above,
  tools,
  button,
}: {
  open: boolean // its sheet
  text: string
  onText: (text: string) => void
  onProblem: (words: string) => void
  label: string
  placeholder: string
  field: Ref<ComponentRef<typeof TextInput>>
  above?: ReactNode // what has been put in it besides words
  tools?: ReactNode
  button: { icon: IconName; label: string; disabled: boolean; busy: boolean; onPress: () => void }
}) {
  const c = useColors()
  const dark = useDark()
  const voice = useVoice({ long: true, text, onText, onProblem })
  // Put away while listening: nobody means to be heard then.
  const { finish } = voice
  useEffect(() => {
    if (!open) finish()
  }, [open, finish])
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.composer }}>
      {above}
      <TextInput
        ref={field}
        value={text}
        onChangeText={onText}
        placeholder={placeholder}
        accessibilityLabel={label}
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
            {tools}
            <View style={{ flex: 1 }} />
            {voice.available ? <Round quiet icon="mic" label="Speak" onPress={voice.start} /> : null}
          </>
        )}
        <Round
          {...button}
          onPress={() => {
            voice.finish()
            button.onPress()
          }}
        />
      </View>
    </View>
  )
}
