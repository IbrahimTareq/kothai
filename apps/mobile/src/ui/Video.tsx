// A YouTube video at the top of its save, above the text so that it stays in
// sight while its transcript is read. YouTube is asked for nothing until play is
// pressed: it learns of a visit from its frame alone.
import { useIsFocused } from 'expo-router'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { leaves, VIDEO_PAGE, videoPage } from '../lib/video'
import { Icon } from './Icon'
import { Picture } from './Picture'
import type { PlayerHandle } from './Player'

export function Video({
  id,
  thumb,
  title,
  focused,
  onTime,
  ref,
}: {
  id: string
  thumb: string | null
  title: string
  focused: boolean // the save in front, of those a swipe has beside it
  onTime: (seconds: number) => void
  ref?: Ref<PlayerHandle>
}) {
  const web = useRef<WebView<object>>(null)
  const next = useRef(0)
  // The second it was opened at, kept as it was: a new page would load it anew.
  const [opened, setOpened] = useState<number | null>(null)
  const on = opened !== null && focused
  useEffect(() => {
    if (!focused) setOpened(null)
  }, [focused])

  const run = (js: string) => web.current?.injectJavaScript(`${js};true`)
  // Under another screen, a chat about it say, it would talk unseen.
  const showing = useIsFocused()
  useEffect(() => {
    if (!showing) web.current?.injectJavaScript(`command('pauseVideo');true`)
  }, [showing])

  useImperativeHandle(ref, () => ({
    seek(seconds, play) {
      next.current = seconds
      if (on) run(`command('seekTo',${Number(seconds)},true)${play ? `;command('playVideo')` : ''}`)
      else if (play) setOpened(seconds)
    },
  }))

  return (
    <View style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }}>
      {on ? (
        // `object`: its own default is undefined, which makes every prop `never`.
        <WebView<object>
          ref={web}
          source={{ html: videoPage(id, opened), baseUrl: VIDEO_PAGE }}
          style={{ flex: 1, backgroundColor: '#000' }}
          scrollEnabled={false}
          allowsInlineMediaPlayback
          allowsFullscreenVideo
          mediaPlaybackRequiresUserAction={false}
          // Its links ask for a window of their own; refused one, they come below.
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={r => {
            if (r.isTopFrame === false || !leaves(r.url)) return true
            Linking.openURL(r.url).catch(() => {})
            return false
          }}
          onMessage={e => onTime(Number(e.nativeEvent.data))}
        />
      ) : (
        <Pressable
          onPress={() => setOpened(next.current)}
          accessibilityRole="button"
          accessibilityLabel={title ? `Play ${title}` : 'Play'}
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
        >
          {thumb ? (
            <Picture path={thumb} ratio={16 / 9} style={{ position: 'absolute', top: 0, left: 0, right: 0 }} />
          ) : null}
          {/* Over a picture, so its own ground in both themes, as on the web. */}
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(0,0,0,0.62)',
            }}
          >
            <Icon name="play" size={30} color="#ffffff" />
          </View>
        </Pressable>
      )}
    </View>
  )
}
