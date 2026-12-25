import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Platform, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PAGE, useColors } from '../theme'
import { IconButton } from './controls'
import { Text } from './Text'

// The bar of a screen opened over the tabs.
export function Bar({
  title,
  close,
  onBack,
  children,
}: {
  title?: string
  close?: boolean
  onBack?: () => void // instead of leaving the screen
  children?: ReactNode
}) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        // What closes is a sheet, and iPhone's already starts below the clock.
        paddingTop: close && Platform.OS === 'ios' ? 8 : insets.top,
        paddingHorizontal: 4,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: c.bg,
      }}
    >
      <IconButton
        icon={close ? 'close' : 'back'}
        label={close ? 'Close' : 'Back'}
        // Opened from a link there is nothing to go back to.
        onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
      />
      <Text variant="ui" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>
        {title}
      </Text>
      <View style={{ minWidth: 44, flexDirection: 'row', justifyContent: 'flex-end' }}>{children}</View>
    </View>
  )
}

// A tab's title, with its count or its one action beside it.
export function Title({ children, count, action }: { children: string; count?: number; action?: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        paddingTop: insets.top + 16,
        paddingHorizontal: PAGE,
        paddingBottom: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <Text variant="display" accessibilityRole="header" numberOfLines={1} style={{ flex: 1 }}>
        {children}
      </Text>
      {count === undefined ? null : (
        <Text variant="label" tone="mute" accessibilityLabel={`${count} saved`}>
          {count.toLocaleString('en')}
        </Text>
      )}
      {action}
    </View>
  )
}
