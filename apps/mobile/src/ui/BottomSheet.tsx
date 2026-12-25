import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import {
  GestureDetector,
  GestureHandlerRootView,
  ScrollView as GestureScrollView,
  usePanGesture,
} from 'react-native-gesture-handler'
import Animated, {
  Easing,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'

import { radius, useColors } from '../theme'
import { useKeyboardHeight } from './useKeyboardHeight'

const OPEN = { duration: 280, easing: Easing.out(Easing.cubic) }
const CLOSE = { duration: 220, easing: Easing.in(Easing.cubic) }
const SETTLE = { damping: 26, stiffness: 260, mass: 0.9 }
/** Dragged further down than this share of its height, the sheet closes on release. */
const DISMISS_SHARE = 0.3
/** A downward flick faster than this (points/second) closes it from anywhere. */
const DISMISS_VELOCITY = 900

const SheetScrollView = Animated.createAnimatedComponent(GestureScrollView)

/**
 * The app's slide-up sheet: a dimmed backdrop, a rounded
 * panel with a grabber, sliding up from the bottom edge. Drag it down to put
 * it away, or tap the backdrop; let go early and it springs back.
 *
 * By default the whole panel drags, which suits short sheets of buttons and
 * rows (a tap still taps; the drag only starts once the finger moves). For a
 * sheet whose body is a long list, set `scroll`: the sheet scrolls its
 * children itself and, like a system sheet, a downward drag that starts with
 * the list at its top (or reaches it) pulls the sheet down. `header` stays
 * above the list. For a body with its own vertical drags (reorderable rows),
 * set `dragFromContent={false}` and only the grabber strip drags.
 *
 * It stays mounted while it slides away, so content that comes from a prop
 * which clears on close should be held with `useRetained`.
 */
export function BottomSheet({
  visible,
  onClose,
  onShown,
  onDismissed,
  children,
  padded = true,
  bottomInset = 20,
  maxHeight,
  dragFromContent = true,
  scroll = false,
  header,
  footer,
  contentContainerStyle,
  style,
}: {
  visible: boolean
  onClose: () => void
  /** Once its window is up: where to focus a field. `autoFocus` asks too early for Android's keyboard. */
  onShown?: () => void
  /** After the slide-out has finished and the Modal is gone (iOS only; Android never needs it). */
  onDismissed?: () => void
  children: ReactNode
  /** 16pt side padding; turn off when the body (e.g. a ScrollView) pads itself. */
  padded?: boolean
  /** Space under the content, above the home indicator. */
  bottomInset?: number
  maxHeight?: number
  dragFromContent?: boolean
  /** Scroll the children, handing the drag to the sheet when the list is at its top. */
  scroll?: boolean
  /** With `scroll`: fixed above the list. */
  header?: ReactNode
  /** With `scroll`: fixed under the list. */
  footer?: ReactNode
  /** With `scroll`: the list's content style. */
  contentContainerStyle?: StyleProp<ViewStyle>
  style?: StyleProp<ViewStyle>
}) {
  const c = useColors()
  const keyboard = useKeyboardHeight()
  const insets = useSafeAreaInsets()
  const { height: screen } = useWindowDimensions()

  // Mounted from the moment it's asked for until it has slid away.
  const [mounted, setMounted] = useState(visible)
  if (visible && !mounted) setMounted(true)

  const offset = useSharedValue(screen)
  const sheetHeight = useSharedValue(0)
  // Whether the panel has been laid out since it was mounted; it slides in
  // from its own height, so it can't start until that's known.
  const measured = useRef(false)

  const unmount = () => {
    measured.current = false
    setMounted(false)
  }

  useEffect(() => {
    if (!mounted) return
    if (visible) {
      if (measured.current) offset.set(withTiming(0, OPEN))
      return
    }
    offset.set(
      withTiming(sheetHeight.get() || screen, CLOSE, finished => {
        if (finished) scheduleOnRN(unmount)
      }),
    )
  }, [visible, mounted, offset, sheetHeight, screen])

  function onLayout(e: LayoutChangeEvent) {
    const h = e.nativeEvent.layout.height
    sheetHeight.set(h)
    if (measured.current) return
    measured.current = true
    if (!visible) return
    offset.set(h)
    offset.set(withTiming(0, OPEN))
  }

  // With `scroll`: where the list is, and where it was when the drag began.
  // The list spends the drag first; what's left moves the sheet.
  const scroller = useAnimatedRef<Animated.ScrollView>()
  const scrollY = useSharedValue(0)
  const scrollAtStart = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler(e => {
    scrollY.set(e.contentOffset.y)
  })

  const dragStart = useSharedValue(0)
  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    // Sideways drags (a volume line, a carousel) belong to the content.
    failOffsetX: [-16, 16],
    onBegin: () => {
      'worklet'
      dragStart.set(offset.get())
      scrollAtStart.set(scroll ? scrollY.get() : 0)
    },
    onUpdate: e => {
      'worklet'
      // It follows the finger down; it doesn't lift off the bottom edge.
      const next = Math.max(0, dragStart.get() + e.translationY - scrollAtStart.get())
      offset.set(next)
      // While the sheet is moving, the list holds still at its top.
      if (scroll && next > 0) scrollTo(scroller, 0, 0, false)
    },
    onDeactivate: e => {
      'worklet'
      const h = sheetHeight.get()
      const at = offset.get()
      // A drag that only scrolled the list leaves the sheet alone.
      if (at <= 0) return
      const dismiss = e.velocityY > DISMISS_VELOCITY || (h > 0 && at > h * DISMISS_SHARE)
      // If it does close, the close effect takes over and slides it the rest of the way.
      if (!dismiss) offset.set(withSpring(0, { ...SETTLE, velocity: e.velocityY }))
      if (dismiss) scheduleOnRN(onClose)
    },
  })

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: offset.get() }] }))
  const backdropStyle = useAnimatedStyle(() => {
    const h = sheetHeight.get()
    if (h <= 0) return { opacity: 0 }
    return { opacity: 1 - Math.min(1, Math.max(0, offset.get() / h)) }
  })

  const grabber = (
    <View
      // A taller strip than it looks, so it's easy to catch; the negative
      // margin keeps the content where it was.
      style={{
        alignSelf: 'stretch',
        alignItems: 'center',
        paddingTop: 8,
        paddingBottom: 12,
        marginBottom: -12,
      }}
    >
      <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.line }} />
    </View>
  )

  const panel = (
    <Animated.View
      onLayout={onLayout}
      accessibilityViewIsModal
      style={[
        {
          maxHeight,
          backgroundColor: c.raise,
          borderTopLeftRadius: radius.card,
          borderTopRightRadius: radius.card,
          paddingHorizontal: padded ? 16 : 0,
          // Android's keyboard height leaves out the navigation bar under it.
          paddingBottom: (keyboard && Platform.OS === 'ios' ? keyboard : keyboard + insets.bottom) + bottomInset,
        },
        style,
        sheetStyle,
      ]}
    >
      {dragFromContent ? grabber : <GestureDetector gesture={pan}>{grabber}</GestureDetector>}
      {scroll ? (
        <>
          {header}
          <SheetScrollView
            ref={scroller}
            // Runs alongside the sheet's drag, so each can take its share.
            simultaneousWith={pan}
            onScroll={onScroll}
            scrollEventThrottle={16}
            // No rubber band at the top: pulling past it moves the sheet.
            bounces={false}
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={contentContainerStyle}
            // A field in it can be up, and a tap on a choice is not a tap on the keyboard.
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </SheetScrollView>
          {footer}
        </>
      ) : (
        children
      )}
    </Animated.View>
  )

  return (
    <Modal
      visible={mounted}
      onShow={() => {
        if (onShown) setTimeout(onShown, 100)
      }}
      onDismiss={onDismissed}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* Gestures inside a Modal need their own root view. */}
      <GestureHandlerRootView style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.62)' }, backdropStyle]}>
          <Pressable onPress={onClose} accessibilityLabel="Close" style={{ flex: 1 }} />
        </Animated.View>
        {dragFromContent ? <GestureDetector gesture={pan}>{panel}</GestureDetector> : panel}
      </GestureHandlerRootView>
    </Modal>
  )
}
