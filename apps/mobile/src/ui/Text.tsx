import { Children, type ComponentRef, type Ref } from 'react'
import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native'
import { fonts, useColors } from '../theme'

// size, line height, tracking, and how far it grows with the phone's text size:
// large text grows less, so a title never ends up smaller than its body.
const SCALE = {
  display: [32, 36, -0.7, 1.25],
  title: [22, 28, -0.4, 1.3],
  titleSm: [19, 24, -0.3, 1.4],
  reading: [17, 27, -0.2, 1.5],
  lead: [16, 22, -0.2, 1.6],
  copy: [15, 22, -0.1, 1.7],
  ui: [14, 20, -0.1, 1.7],
  meta: [13, 18, 0, 1.7],
  label: [11, 14, 0.8, 1.6], // counts and times only
} as const
export type Variant = keyof typeof SCALE

export interface TextProps extends RNTextProps {
  variant?: Variant
  tone?: 'ink' | 'dim' | 'mute' | 'onAccent' | 'danger'
  ref?: Ref<ComponentRef<typeof RNText>>
}

export function textStyle(variant: Variant): TextStyle {
  const [fontSize, lineHeight, letterSpacing] = SCALE[variant]
  return { fontFamily: variant === 'label' ? fonts.mono : fonts.regular, fontSize, lineHeight, letterSpacing }
}

export function Text({ variant = 'copy', tone = 'ink', style, children, ...rest }: TextProps) {
  const c = useColors()
  return (
    <RNText maxFontSizeMultiplier={SCALE[variant][3]} {...rest} style={[textStyle(variant), { color: c[tone] }, style]}>
      {/* Not textTransform: Android measures the text before applying it, and
          the wider capitals then wrap. */}
      {variant === 'label' ? Children.map(children, x => (typeof x === 'string' ? x.toUpperCase() : x)) : children}
    </RNText>
  )
}
