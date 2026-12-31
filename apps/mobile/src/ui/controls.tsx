import type { ComponentProps, ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import { haptics } from '../lib/haptics'
import { fonts, radius, useColors, useDark } from '../theme'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'

const pressed = (on: boolean): ViewStyle => ({ opacity: on ? 0.6 : 1 })

export function Button({
  label,
  icon,
  tone = 'solid',
  busy,
  disabled,
  onPress,
  style,
}: {
  label: string
  icon?: IconName
  tone?: 'solid' | 'line'
  busy?: boolean
  disabled?: boolean
  onPress: () => void
  style?: StyleProp<ViewStyle>
}) {
  const c = useColors()
  const fg = tone === 'solid' ? c.onAccent : c.ink
  return (
    <Pressable
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      style={s => [
        styles.button,
        tone === 'solid' ? { backgroundColor: c.accent } : { borderWidth: 1, borderColor: c.line },
        disabled ? { opacity: 0.35 } : pressed(s.pressed),
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <Text variant="ui" maxFontSizeMultiplier={1.4} style={{ color: fg, fontFamily: fonts.medium }}>
        {label}
      </Text>
    </Pressable>
  )
}

export function IconButton({
  icon,
  label,
  onPress,
  color,
  size = 22,
}: {
  icon: IconName
  label: string
  onPress: () => void
  color?: string
  size?: number
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={s => [styles.icon, pressed(s.pressed)]}
    >
      <Icon name={icon} size={size} color={color} />
    </Pressable>
  )
}

// The round button inside a box that is typed into.
export function Round({
  icon,
  label,
  quiet,
  disabled,
  busy,
  onPress,
}: {
  icon: IconName
  label: string
  quiet?: boolean // beside the one that sends
  disabled?: boolean
  busy?: boolean
  onPress: () => void
}) {
  const c = useColors()
  const ink = quiet ? c.ink : c.onAccent
  return (
    <Pressable
      disabled={disabled || busy}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      hitSlop={quiet ? 3 : 8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      style={s => [
        styles.round,
        { backgroundColor: quiet ? undefined : c.accent },
        disabled ? { opacity: 0.25 } : pressed(s.pressed),
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : <Icon name={icon} size={quiet ? 20 : 17} color={ink} />}
    </Pressable>
  )
}

// A word that does something, where a button would be too much.
export function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      hitSlop={6}
      accessibilityRole="button"
      style={s => [{ minHeight: 44, justifyContent: 'center', paddingLeft: 12 }, pressed(s.pressed)]}
    >
      <Text variant="ui" tone="mute">
        {label}
      </Text>
    </Pressable>
  )
}

export function Chip({
  label,
  on,
  icon,
  count,
  removes,
  onPress,
}: {
  label: string
  on?: boolean
  count?: number
  removes?: boolean // a press takes it off, and it says so
  icon?: IconName
  onPress?: () => void
}) {
  const c = useColors()
  const fg = on ? c.onAccent : c.dim
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        haptics.select()
        onPress?.()
      }}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={removes ? `Remove ${label}` : count === undefined ? label : `${label}, ${count}`}
      accessibilityState={{ selected: !!on }}
      style={s => [
        styles.chip,
        on ? { backgroundColor: c.accent, borderColor: c.accent } : { borderColor: c.line },
        pressed(s.pressed),
      ]}
    >
      {icon ? <Icon name={icon} size={13} color={fg} /> : null}
      <Text variant="meta" maxFontSizeMultiplier={1.4} numberOfLines={1} style={{ color: fg }}>
        {label}
      </Text>
      {count === undefined ? null : (
        <Text variant="meta" maxFontSizeMultiplier={1.4} style={{ color: fg, opacity: 0.55 }}>
          {count.toLocaleString('en')}
        </Text>
      )}
      {removes ? <Icon name="close" size={11} color={fg} /> : null}
    </Pressable>
  )
}

export function Field({ style, ref, ...rest }: ComponentProps<typeof TextInput>) {
  const c = useColors()
  const dark = useDark()
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={c.mute}
      selectionColor={c.ink}
      cursorColor={c.ink}
      keyboardAppearance={dark ? 'dark' : 'light'}
      maxFontSizeMultiplier={1.4}
      {...rest}
      style={[styles.field, { backgroundColor: c.raise, borderColor: c.line, color: c.ink }, style]}
    />
  )
}

// A tappable line of a sheet or of Settings.
export function Row({
  label,
  detail,
  icon,
  trailing,
  danger,
  first,
  expanded,
  onPress,
}: {
  label: string
  detail?: string
  icon?: IconName
  trailing?: ReactNode
  danger?: boolean
  first?: boolean
  expanded?: boolean // for one that opens in place
  onPress?: () => void
}) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      // Its controls are pressed one by one: as one element a screen reader never reached them.
      accessible={!!onPress || !trailing}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      style={s => [
        styles.row,
        first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
        pressed(s.pressed),
      ]}
    >
      {icon ? (
        // One width for all: a brand is drawn wider, and pushed its label out of line.
        <View style={{ width: 18, alignItems: 'center' }}>
          <Icon name={icon} size={18} color={danger ? c.danger : c.dim} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="lead" tone={danger ? 'danger' : 'ink'}>
          {label}
        </Text>
        {detail ? (
          <Text variant="meta" tone="mute">
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
    </Pressable>
  )
}

// One of a few, all in sight.
export function Choice<T extends string>({
  value,
  options,
  disabled,
  onChange,
}: {
  value: T
  options: Record<T, string>
  disabled?: boolean
  onChange: (v: T) => void
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {(Object.keys(options) as T[]).map(o => (
        <Chip key={o} label={options[o]} on={o === value} onPress={disabled ? undefined : () => onChange(o)} />
      ))}
    </View>
  )
}

// What a screen says when it has nothing to list.
export function Message({
  title,
  body,
  action,
}: {
  title: string
  body?: string
  action?: { label: string; onPress: () => void }
}) {
  return (
    <View style={styles.message}>
      <Text variant="title" style={{ textAlign: 'center' }}>
        {title}
      </Text>
      {body ? (
        <Text tone="mute" style={{ textAlign: 'center' }}>
          {body}
        </Text>
      ) : null}
      {action ? <Button tone="line" label={action.label} onPress={action.onPress} style={{ marginTop: 12 }} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    minHeight: 46,
    paddingHorizontal: 20,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    maxWidth: 260,
    paddingHorizontal: 13,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  field: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: radius.card,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 54, paddingVertical: 10 },
  message: { alignItems: 'center', gap: 8, paddingHorizontal: 32, paddingVertical: 64 },
})
