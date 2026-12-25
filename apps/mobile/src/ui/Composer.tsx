import { useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { haptics } from '../lib/haptics'
import { fonts, PAGE, radius, useColors, useDark } from '../theme'
import { Icon } from './Icon'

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
          paddingLeft: 18,
          paddingRight: 6,
        }}
      >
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
        <Pressable
          disabled={!ready}
          onPress={() => {
            haptics.tap()
            if (onStop) return onStop()
            onSend(text.trim())
            setText('')
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={onStop ? 'Stop' : 'Send question'}
          accessibilityState={{ disabled: !ready }}
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            borderRadius: 19,
            marginBottom: 6,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: c.accent,
            opacity: !ready ? 0.25 : pressed ? 0.6 : 1,
          })}
        >
          <Icon name={onStop ? 'stop' : 'send'} size={17} color={c.onAccent} />
        </Pressable>
      </View>
    </View>
  )
}
