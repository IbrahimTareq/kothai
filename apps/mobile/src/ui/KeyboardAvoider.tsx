import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  Keyboard,
  LayoutAnimation,
  Platform,
  View,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

type Motion = { duration: number; easing?: string }

/**
 * Pads its bottom by however much of it the keyboard covers, so a composer
 * pinned to the bottom stays above the keyboard while you type.
 *
 * Use it in place of React Native's KeyboardAvoidingView, which gets two
 * cases wrong here. It compares the keyboard's position on screen with its
 * own frame measured against its parent, so in a sheet or below a header it
 * leaves part of the input covered. And on Android it has no mode that
 * works: apps are always edge-to-edge, so the window no longer shrinks for
 * the keyboard. This measures itself in window coordinates on both
 * platforms. If the system does resize the window, the overlap measures as
 * zero and no padding is added.
 *
 * `onSettled` runs once the padding has finished moving, with how much it
 * changed (positive when the keyboard took more room). Scroll views inside
 * use it to keep what was above the composer in view: scrolling while the
 * padding still animates is clamped to the old height.
 */
export function KeyboardAvoider({
  children,
  style,
  onLayout,
  onSettled,
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  onLayout?: (e: LayoutChangeEvent) => void
  onSettled?: (change: number) => void
}) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  /** Top of the keyboard in window coordinates, or null while it's hidden. */
  const keyboardTop = useRef<number | null>(null)
  const insetRef = useRef(0)
  const [inset, setInset] = useState(0)
  const settledRef = useRef(onSettled)
  useEffect(() => {
    settledRef.current = onSettled
  })
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function measure(motion?: Motion) {
    const node = ref.current
    const top = keyboardTop.current
    if (!node) return
    if (top == null) {
      apply(0, motion)
      return
    }
    node.measureInWindow((_x: number, y: number, _w: number, height: number) => {
      apply(Math.max(0, Math.round(y + height - top)), motion)
    })
  }

  function apply(next: number, motion?: Motion) {
    const change = next - insetRef.current
    if (change === 0) return
    insetRef.current = next
    const duration = motion?.duration ?? 0
    if (duration > 0) {
      LayoutAnimation.configureNext({
        duration,
        update: {
          duration,
          type:
            motion?.easing === 'keyboard' || !motion?.easing
              ? LayoutAnimation.Types.keyboard
              : LayoutAnimation.Types.easeInEaseOut,
        },
      })
    }
    setInset(next)
    if (settleTimer.current) clearTimeout(settleTimer.current)
    // A frame past the animation, so the new height has reached the screen.
    settleTimer.current = setTimeout(() => {
      settledRef.current?.(change)
      // Measure again in case this view was still moving when the keyboard
      // arrived (a sheet sliding up as its input autofocuses). It stops once
      // a measurement changes nothing.
      measure({ duration: 150, easing: 'easeInEaseOut' })
    }, duration + 16)
  }

  useEffect(() => {
    // iOS reports the keyboard before it moves, so the padding can move with
    // it; Android only reports once it's up.
    const show = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow'
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const onShow = (e: KeyboardEvent) => {
      keyboardTop.current = e.endCoordinates.screenY
      measure({ duration: e.duration, easing: e.easing })
    }
    const onHide = (e: KeyboardEvent) => {
      keyboardTop.current = null
      measure({ duration: e.duration, easing: e.easing })
    }
    const subs = [Keyboard.addListener(show, onShow), Keyboard.addListener(hide, onHide)]
    return () => {
      for (const s of subs) s.remove()
      if (settleTimer.current) clearTimeout(settleTimer.current)
    }
    // measure/apply only touch refs and a state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <View
      ref={ref}
      style={[{ flex: 1 }, style, { paddingBottom: inset }]}
      // The frame moving (a sheet settling, the window resizing) changes how
      // much the keyboard covers.
      onLayout={e => {
        onLayout?.(e)
        measure()
      }}
    >
      {children}
    </View>
  )
}
