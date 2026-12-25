// An episode's player, along the foot of its save: play, where it is, and a line
// to press to go elsewhere. It goes on with the screen off. Nothing is loaded
// until it is asked for, and one thing plays at a time.
import { stamp } from '@kothai/api/transcript'
import { type AudioPlayer, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PAGE, useColors } from '../theme'
import { IconButton } from './controls'
import { Text } from './Text'

export interface PlayerHandle {
  /** Goes to that second, and plays only if asked to. */
  seek(seconds: number, play?: boolean): void
}

let playing: { id: string; player: AudioPlayer } | null = null
/** Stops whatever plays, unless it is this save's. */
export function silence(id: string) {
  if (!playing || playing.id === id) return
  playing.player.pause()
  playing = null
}

const clock = (seconds: number) => stamp(seconds).slice(1, -1)
const SKIP = 15

export function Player({
  id,
  source,
  title,
  length,
  focused,
  read,
  onTime,
  ref,
}: {
  id: string
  source: { uri: string; headers?: Record<string, string> }
  title: string
  length: number | null // what its feed said; the file's own once it is loaded
  focused: boolean
  read: boolean // whether its transcript is on the page
  onTime: (seconds: number) => void
  ref?: Ref<PlayerHandle>
}) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  // From the first press on. A save only seen going past has none, and one swiped
  // away from gives its player up, which is what stops it.
  const [wanted, setWanted] = useState(false)
  const [at, setAt] = useState(0) // where to begin
  const [width, setWidth] = useState(0)
  const on = wanted && focused
  const player = useAudioPlayer(on ? source : null, { updateInterval: 500 })
  const status = useAudioPlayerStatus(player)
  useEffect(() => {
    if (!focused) setWanted(false)
  }, [focused])

  const go = (seconds: number) => {
    // One of another save, or of this one opened twice.
    if (playing && playing.player !== player) playing.player.pause()
    playing = { id, player }
    player.seekTo(seconds).catch(() => {})
    player.play()
    // Android stops a player with no controls there after three minutes.
    player.setActiveForLockScreen(true, { title }, { showSeekForward: true, showSeekBackward: true })
  }
  const start = useRef(go)
  start.current = go
  const from = useRef(0)
  from.current = at
  useEffect(() => {
    if (!on) return
    let live = true
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' })
      .catch(() => {})
      .then(() => live && start.current(from.current))
    return () => {
      live = false
      if (playing?.player === player) playing = null
    }
    // `player` is made anew with its source: this is once for each.
  }, [on, player, id])

  const seek = (seconds: number, play?: boolean) => {
    setAt(seconds)
    if (on) {
      if (play) go(seconds)
      else player.seekTo(seconds).catch(() => {})
    } else if (play) setWanted(true)
  }
  useImperativeHandle(ref, () => ({ seek }))

  const now = on ? status.currentTime : at
  const heard = useRef(onTime)
  heard.current = onTime
  const second = Math.floor(status.currentTime)
  useEffect(() => {
    if (on) heard.current(second)
  }, [on, second])

  const total = (on && status.duration) || length || 0
  const toggle = () => {
    if (!on) return setWanted(true)
    if (status.playing) player.pause()
    // At its end there is nothing left to play from there.
    else go(total && now >= total - 1 ? 0 : now)
  }
  const skip = (by: number) => seek(Math.max(0, Math.min(total || now + by, now + by)), on && status.playing)
  return (
    <View
      style={{
        paddingHorizontal: PAGE,
        paddingTop: 8,
        paddingBottom: insets.bottom + 8,
        borderTopWidth: 1,
        borderTopColor: c.line2,
        backgroundColor: c.bg,
      }}
    >
      {on && status.error ? (
        <Text tone="mute">
          {read
            ? "The episode can't be played any more. Its transcript is still here."
            : "The episode can't be played any more."}
        </Text>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton
            icon={on && status.playing ? 'pause' : 'play'}
            label={on && status.playing ? 'Pause' : 'Play'}
            onPress={toggle}
          />
          <Pressable
            style={{ flex: 1, height: 44, justifyContent: 'center' }}
            onLayout={e => setWidth(e.nativeEvent.layout.width)}
            onPress={e => width && total && seek((e.nativeEvent.locationX / width) * total, on && status.playing)}
            accessibilityRole="adjustable"
            accessibilityLabel="Place in the episode"
            accessibilityValue={{ text: `${clock(now)} of ${clock(total)}` }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={e => skip(e.nativeEvent.actionName === 'increment' ? SKIP : -SKIP)}
          >
            <View style={{ height: 3, borderRadius: 2, backgroundColor: c.line }}>
              <View
                style={{
                  height: 3,
                  borderRadius: 2,
                  width: `${total ? Math.min(100, (now / total) * 100) : 0}%`,
                  backgroundColor: c.ink,
                }}
              />
            </View>
          </Pressable>
          <Text variant="label" tone="mute">
            {`${clock(now)} / ${clock(total)}`}
          </Text>
        </View>
      )}
    </View>
  )
}
