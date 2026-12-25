import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'

/**
 * The app's haptics, by meaning. Use these rather than expo-haptics directly,
 * so the same kind of action always feels the same.
 *
 * iOS uses the Taptic Engine. Android uses the system's own touch feedback,
 * which Expo recommends over driving the vibrator; the types that need a
 * newer Android fall back to the vibrator.
 *
 * Keep them to things the person did: nothing for audio moving on by itself.
 */

/** One touch often passes through two of these (a button, then the sheet it opens). */
const SAME_TOUCH_MS = 60
let lastAt = -Infinity

function play(ios: () => Promise<void>, android: () => Promise<void>, always = false) {
  const now = Date.now()
  // An outcome always plays; a touch right behind another is the same touch.
  if (!always && Math.abs(now - lastAt) < SAME_TOUCH_MS) return
  lastAt = now
  void (async () => {
    try {
      if (Platform.OS === 'android') await android().catch(ios)
      else await ios()
    } catch {
      // No haptics on this device: nothing to tell the person.
    }
  })()
}

export const haptics = {
  /** A choice changed: a picker row, a toggle, a sheet opening. */
  select: () =>
    play(
      () => Haptics.selectionAsync(),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick),
    ),
  /** A button did something: play, skip, follow, like. */
  tap: () =>
    play(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click),
    ),
  /** A drag reached the point where letting go does it. A tick there was too faint to notice. */
  arm: () =>
    play(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Toggle_On),
    ),
  /** And went back before it. */
  disarm: () =>
    play(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Toggle_Off),
    ),
  /** Something was kept: bookmarking a moment. */
  mark: () =>
    play(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press),
    ),
  /** Something the person was waiting on worked. */
  success: () =>
    play(
      () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
      () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
      true,
    ),
}
