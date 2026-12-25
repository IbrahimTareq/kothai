// A reel or a TikTok, in its own site's player where its picture is. As with a video
// (Video.tsx), the site is asked for nothing until play is pressed.
import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Linking, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { leaves, TIKTOK, tiktokPage, VIDEO_PAGE } from '../lib/video'
import { Icon } from './Icon'

// Instagram's player: who posted it, then the video, four wide by five tall.
const HEADER = 54
const RATIO = 5 / 4
// Its page names no width, so a phone drew it as for a desk, too small to read.
// And its own play button is in the way: the person has pressed one already.
const PLAY = `(function(){
  var m = document.createElement('meta')
  m.name = 'viewport'
  m.content = 'width=device-width,initial-scale=1'
  document.head.appendChild(m)
  var tries = 0
  var timer = setInterval(function(){
    var v = document.querySelector('video')
    if ((v && !v.paused) || ++tries > 20) return clearInterval(timer)
    var at = document.elementFromPoint(innerWidth / 2, ${HEADER} + innerWidth * ${RATIO} / 2)
    if (at) at.click()
  }, 500)
})();true`

export function Reel({
  player,
  title,
  focused,
  children,
}: {
  player: string
  title: string
  focused: boolean // the save in front, of those a swipe has beside it
  children: ReactNode // its picture
}) {
  const { width, height } = useWindowDimensions()
  const tiktok = player.startsWith(TIKTOK)
  // TikTok's is all video, as tall as its picture was: the card under it stays put.
  const tall = tiktok ? Math.min((width * 16) / 9, height * 0.7) : HEADER + width * RATIO
  const web = useRef<WebView<object>>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!focused) setOn(false)
  }, [focused])
  // Under another screen it would talk unseen.
  const showing = useIsFocused()
  useEffect(() => {
    if (!showing)
      web.current?.injectJavaScript(`${tiktok ? 'pause()' : "document.querySelector('video')?.pause()"};true`)
  }, [showing, tiktok])

  if (on)
    return (
      <WebView<object>
        ref={web}
        source={tiktok ? { html: tiktokPage(player), baseUrl: VIDEO_PAGE } : { uri: player }}
        style={{ width, height: tall, flex: 0, backgroundColor: '#000' }}
        scrollEnabled={false}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows={false}
        injectedJavaScript={tiktok ? undefined : PLAY}
        onShouldStartLoadWithRequest={r => {
          if (r.isTopFrame === false || r.url.split(/[?#]/)[0] === player || !leaves(r.url) || !/^https?:/.test(r.url))
            return true
          Linking.openURL(r.url).catch(() => {})
          return false
        }}
      />
    )
  return (
    <Pressable
      onPress={() => setOn(true)}
      accessibilityRole="button"
      accessibilityLabel={title ? `Play ${title}` : 'Play'}
    >
      {children}
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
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
      </View>
    </Pressable>
  )
}
