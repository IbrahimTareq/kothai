import { LinearGradient } from 'expo-linear-gradient'
import type { Ref } from 'react'
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler'
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'

import { useColors } from '../theme'

// One the tabs' swipe knows of: on iPhone a swipe along a plain row turned the
// page under it instead.
const RowScrollView = Animated.createAnimatedComponent(GestureScrollView)

type Props = Omit<ScrollViewProps, 'horizontal' | 'style' | 'onScroll'> & {
  ref?: Ref<Animated.ScrollView>
  /** Applied to the wrapper, so the fades sit on the row's outer edges. */
  style?: StyleProp<ViewStyle>
  /** The colour the row sits on. Defaults to the app canvas. */
  fadeColor?: string
  /** How far in from each edge the fade reaches. */
  fadeWidth?: number
}

/** A hex or rgb(a) colour at zero alpha, so the gradient fades without greying. */
function transparent(color: string) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}00`
  const rgb = color.match(/^rgba?\(([^,]+),([^,]+),([^,)]+)/i)
  if (rgb) return `rgba(${rgb[1]},${rgb[2]},${rgb[3]},0)`
  return 'rgba(0,0,0,0)'
}

/**
 * A sideways-scrolling row (topic chips, text tabs) whose edges fade into the
 * canvas. Each fade only shows when there's more to scroll on that side, and
 * grows in as the row moves, so a row at rest keeps a clean leading edge.
 */
export function FadeScrollRow({
  ref,
  style,
  fadeColor,
  fadeWidth = 28,
  onLayout,
  onContentSizeChange,
  children,
  ...scrollProps
}: Props) {
  const c = useColors()
  const solid = fadeColor ?? c.bg
  const clear = transparent(solid)
  const x = useSharedValue(0)
  const viewport = useSharedValue(0)
  const content = useSharedValue(0)

  const onScroll = useAnimatedScrollHandler(e => {
    x.set(e.contentOffset.x)
  })
  const leftStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, x.get() / Math.max(1, fadeWidth))),
  }))
  const rightStyle = useAnimatedStyle(() => {
    const remaining = content.get() - viewport.get() - x.get()
    return { opacity: Math.min(1, Math.max(0, remaining / Math.max(1, fadeWidth))) }
  })

  return (
    <View style={style}>
      <RowScrollView
        {...scrollProps}
        ref={ref}
        horizontal
        onScroll={onScroll}
        scrollEventThrottle={16}
        onLayout={(e: LayoutChangeEvent) => {
          viewport.set(e.nativeEvent.layout.width)
          onLayout?.(e)
        }}
        onContentSizeChange={(w, h) => {
          content.set(w)
          onContentSizeChange?.(w, h)
        }}
      >
        {children}
      </RowScrollView>
      {fadeWidth > 0 ? (
        <>
          <Animated.View pointerEvents="none" style={[styles.edge, { left: 0, width: fadeWidth }, leftStyle]}>
            <LinearGradient
              colors={[solid, clear]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.edge, { right: 0, width: fadeWidth }, rightStyle]}>
            <LinearGradient
              colors={[clear, solid]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  edge: { position: 'absolute', top: 0, bottom: 0 },
})
