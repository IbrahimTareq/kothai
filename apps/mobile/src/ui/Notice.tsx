import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo } from 'react-native'
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAccount } from '../lib/account'
import { radius, useColors } from '../theme'
import { Text } from './Text'

const Say = createContext<(message: string) => void>(() => {})
// Silent once the phone has left the connection the caller was on: "Deleted"
// over the new library would be about the old one.
export function useNotice() {
  const say = useContext(Say)
  const { isCurrent } = useAccount()
  return useCallback((message: string) => (isCurrent() ? say(message) : undefined), [say, isCurrent])
}

// One line over whatever screen is up: a save that landed, a change that did not.
export function NoticeProvider({ children }: { children: ReactNode }) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const say = useCallback((text: string) => {
    clearTimeout(timer.current)
    AccessibilityInfo.announceForAccessibility(text)
    setNotice({ text, id: Date.now() })
    timer.current = setTimeout(() => setNotice(null), 3500)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <Say.Provider value={say}>
      {children}
      {notice ? (
        <Animated.View
          key={notice.id}
          entering={FadeInDown.duration(200)}
          exiting={FadeOutDown.duration(160)}
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: insets.bottom + 96,
            alignSelf: 'center',
            backgroundColor: c.accent,
            borderRadius: radius.card,
            paddingHorizontal: 18,
            paddingVertical: 13,
          }}
        >
          <Text variant="ui" tone="onAccent" style={{ textAlign: 'center' }}>
            {notice.text}
          </Text>
        </Animated.View>
      ) : null}
    </Say.Provider>
  )
}
