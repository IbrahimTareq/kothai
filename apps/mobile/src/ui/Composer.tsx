import { useState } from 'react'
import { TextInput, View } from 'react-native'
import { useVoice } from '../lib/useVoice'
import { fonts, PAGE, radius, useColors, useDark } from '../theme'
import { Round } from './controls'
import { useNotice } from './Notice'
import { Wave } from './Wave'

export function Composer({
  onSend,
  onStop,
  bottom = 0,
  placeholder = 'Ask your library',
  autoFocus,
}: {
  onSend: (question: string) => void
  // Given while an answer is being written: the button stops it.
  onStop?: () => void
  bottom?: number
  placeholder?: string
  autoFocus?: boolean
}) {
  const c = useColors()
  const dark = useDark()
  const [text, setText] = useState('')
  const say = useNotice()
  // Put in the box and not sent: what was heard wants a look first.
  const voice = useVoice({ text, onText: setText, onProblem: say })
  const ready = !!onStop || !!text.trim()
  return (
    <View style={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: bottom + 10 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          backgroundColor: c.raise,
          borderColor: c.line,
          borderWidth: 1,
          borderRadius: radius.composer,
          paddingLeft: voice.listening ? 6 : 18,
          paddingRight: 6,
        }}
      >
        {voice.listening ? (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
            <Round quiet icon="close" label="Cancel" onPress={voice.cancel} />
            <Wave level={voice.level} />
          </View>
        ) : (
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            autoFocus={autoFocus}
            accessibilityLabel="Question"
            placeholderTextColor={c.mute}
            selectionColor={c.ink}
            cursorColor={c.ink}
            keyboardAppearance={dark ? 'dark' : 'light'}
            maxFontSizeMultiplier={1.4}
            multiline
            style={{
              flex: 1,
              maxHeight: 140,
              paddingTop: 14,
              paddingBottom: 14,
              fontFamily: fonts.regular,
              fontSize: 16,
              color: c.ink,
            }}
          />
        )}
        <View style={{ flexDirection: 'row', gap: 4, paddingBottom: 6 }}>
          {voice.available && !onStop ? (
            voice.listening ? (
              <Round quiet icon="stop" label="Stop listening" onPress={voice.stop} />
            ) : (
              <Round quiet icon="mic" label="Speak" onPress={voice.start} />
            )
          ) : null}
          <Round
            icon={onStop ? 'stop' : 'send'}
            label={onStop ? 'Stop' : 'Send question'}
            disabled={!ready}
            onPress={() => {
              if (onStop) return onStop()
              voice.finish()
              onSend(text.trim())
              setText('')
            }}
          />
        </View>
      </View>
    </View>
  )
}
