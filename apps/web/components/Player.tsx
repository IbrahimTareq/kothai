// What an episode or a video is played with: the browser's own audio player, or
// YouTube's in a frame. Neither is asked for anything until it is pressed: a
// page that starts talking by itself is a fault, and YouTube learns of a visit
// from the frame alone.
import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { ReactElement, Ref } from 'react'
import { youtubeVideoId } from '@kothai/api/youtube'
import type { UIItem } from '../types'
import { imgGradient } from '../util/format'
import { Icon } from './icons'
import { Button } from '../ui/Button'

export interface PlayerHandle {
  /** Goes to that second, and plays only if asked to. */
  seek(seconds: number, play?: boolean): void
}

interface Props {
  item: UIItem
  onTime: (seconds: number) => void
  ref?: Ref<PlayerHandle>
}

export function Player(props: Props): ReactElement | null {
  const video = youtubeVideoId(props.item.url ?? '')
  if (video) return <Video key={video} id={video} {...props} />
  const src = props.item.audio?.src
  return src ? <Sound key={src} src={src} {...props} /> : null
}

function Sound({ src, item, onTime, ref }: Props & { src: string }): ReactElement {
  const audio = useRef<HTMLAudioElement>(null)
  const [gone, setGone] = useState(false)
  useImperativeHandle(ref, () => ({
    seek(seconds, play) {
      const a = audio.current
      if (!a) return
      a.currentTime = seconds
      // Refused, or its file has gone: the error below says so.
      if (play) a.play()?.catch(() => {})
    },
  }))
  // A show can take an episode down, or move it, long after it was saved.
  if (gone)
    return (
      <p className="exp-article-problem">
        {item.textSource === 'transcript'
          ? 'The episode can’t be played any more. Its transcript is still here.'
          : 'The episode can’t be played any more.'}
      </p>
    )
  return (
    // biome-ignore lint/a11y/useMediaCaption: its transcript is on the page under it
    <audio
      ref={audio}
      className="player-audio"
      controls
      preload="none"
      src={src}
      aria-label={item.title || 'Episode'}
      onTimeUpdate={() => audio.current && onTime(audio.current.currentTime)}
      onError={() => setGone(true)}
    />
  )
}

const YOUTUBE = 'https://www.youtube-nocookie.com'

// Driven by messages to the frame, which is all YouTube's own script does: that
// script would run in this page, with the person's session.
function Video({ id, item, onTime, ref }: Props & { id: string }): ReactElement {
  const frame = useRef<HTMLIFrameElement>(null)
  const next = useRef(0)
  // The second it was opened at, kept as it was: the frame's address made again
  // from the last place gone to loaded it anew at each pressed time, and started
  // a paused video when a citation moved it (final review of this work).
  const [opened, setOpened] = useState<number | null>(null)
  const on = opened !== null
  const tell = (message: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(message), YOUTUBE)
  const command = (func: string, ...args: unknown[]) => tell({ event: 'command', func, args })
  useImperativeHandle(ref, () => ({
    seek(seconds, play) {
      next.current = seconds
      if (on) {
        command('seekTo', seconds, true)
        if (play) command('playVideo')
      } else if (play) setOpened(seconds)
    },
  }))
  const heard = useRef(onTime)
  heard.current = onTime
  useEffect(() => {
    if (!on) return
    const listen = (e: MessageEvent) => {
      if (e.origin !== YOUTUBE || e.source !== frame.current?.contentWindow) return
      const time = timeIn(e.data)
      if (time !== null) heard.current(time)
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [on])
  const query = new URLSearchParams({
    start: String(Math.floor(opened ?? 0)),
    autoplay: '1',
    enablejsapi: '1',
    playsinline: '1',
    rel: '0',
    origin: location.origin,
  })
  return (
    <div className="player-video" style={item.thumb ? undefined : { background: imgGradient(id.length * 7) }}>
      {on ? (
        <iframe
          ref={frame}
          src={`${YOUTUBE}/embed/${id}?${query}`}
          title={item.title || 'Video'}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          // YouTube refuses to play for a page that will not say who it is.
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => tell({ event: 'listening' })}
        />
      ) : (
        <>
          {item.thumb && <img src={item.thumb} alt="" />}
          <Button className="player-start" aria-label="Play" onClick={() => setOpened(next.current)}>
            <Icon name="play" size={30} />
          </Button>
        </>
      )}
    </div>
  )
}

function timeIn(data: unknown): number | null {
  try {
    const time = JSON.parse(String(data))?.info?.currentTime
    return typeof time === 'number' ? time : null
  } catch {
    return null
  }
}
