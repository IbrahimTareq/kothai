import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Pressable } from 'react-native'
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAccount } from '../lib/account'
import { radius, useColors } from '../theme'
import { Text } from './Text'

type Notify = (message: string, undo?: () => void) => void
const Say = createContext<Notify>(() => {})
// Silent once the phone has left the connection the caller was on: "Deleted"
// over the new library would be about the old one.
export function useNotice() {
  const say = useContext(Say)
  const { isCurrent } = useAccount()
  return useCallback<Notify>((message, undo) => (isCurrent() ? say(message, undo) : undefined), [say, isCurrent])
}

// One line over whatever screen is up: a save that landed, a change that did not,
// or one that can be taken back, which stays up long enough to be reached.
export function NoticeProvider({ children }: { children: ReactNode }) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [notice, setNotice] = useState<{ text: string; id: number; undo?: () => void } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const say = useCallback<Notify>((text, undo) => {
    clearTimeout(timer.current)
    AccessibilityInfo.announceForAccessibility(text)
    setNotice({ text, id: Date.now(), undo })
    timer.current = setTimeout(() => setNotice(null), undo ? 6000 : 3500)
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
          pointerEvents={notice.undo ? 'auto' : 'none'}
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
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <Text variant="ui" tone="onAccent" style={{ flex: 1, textAlign: notice.undo ? 'left' : 'center' }}>
            {notice.text}
          </Text>
          {notice.undo ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={14}
              onPress={() => {
                notice.undo?.()
                clearTimeout(timer.current)
                setNotice(null)
              }}
            >
              <Text variant="ui" tone="onAccent" style={{ textDecorationLine: 'underline' }}>
                Undo
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </Say.Provider>
  )
}
