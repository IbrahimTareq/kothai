// An episode or a video on the stage: its player, how far its transcript is, and
// the transcript, which moves the player and is moved by it.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { CITED, type Mark } from '@kothai/api/highlights'
import { timeAt } from '@kothai/api/transcript'
import { Player, type PlayerHandle } from '../components/Player'
import { Transcript } from '../components/Transcript'
import type { UIItem } from '../types'
import { Button } from '../ui/Button'
import { API, apiError } from './api'

/** `item` as the board has it, `full` once it is here whole. */
export function useListen(
  item: UIItem,
  full: UIItem | undefined,
  marks: Mark[],
  onItem: (item: UIItem) => void,
): { player: ReactElement; state: ReactElement | null; transcript: ReactElement | null } {
  const player = useRef<PlayerHandle>(null)
  // The second its paragraph starts at, not each one played: a player says the
  // time four times a second, and a long transcript is drawn again for each.
  const [now, setNow] = useState<number | null>(null)
  const text = full?.textSource === 'transcript' ? full.text : null
  const onTime = (seconds: number) => setNow(text ? Math.floor(seconds) : null)
  const onSeek = useCallback((seconds: number) => player.current?.seek(seconds, true), [])
  useEffect(() => setNow(null), [item.id])

  // A citation opens the moment, paused.
  const cited = marks.find(m => m.id === CITED)?.start
  useEffect(() => {
    const at = text && cited !== undefined ? timeAt(text, cited) : null
    if (at !== null) player.current?.seek(at)
  }, [text, cited])

  return {
    player: <Player item={{ ...item, ...full, thumb: item.thumb }} onTime={onTime} ref={player} />,
    state: full?.audio ? <State item={full} onItem={onItem} /> : null,
    transcript: text ? <Transcript text={text} marks={marks} now={now} onSeek={onSeek} /> : null,
  }
}

const price = (usd: number | null) => (usd === null ? '' : ` (about $${usd.toFixed(2)})`)

function State({ item, onItem }: { item: UIItem; onItem: (item: UIItem) => void }): ReactElement | null {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { audio } = item
  if (!audio) return null
  const { state, note, costUsd } = audio
  const ask = async () => {
    setAsking(true)
    setError(null)
    try {
      onItem(await API.transcribe(item.id))
    } catch (e) {
      setError(apiError(e, 'Couldn’t ask for that. Try again.'))
    }
    setAsking(false)
  }
  const said =
    note ??
    (state === 'off'
      ? 'Connect a speech model in Settings to get a transcript.'
      : state === 'failed'
        ? 'This couldn’t be transcribed.'
        : null)
  const waits = state === 'ask' || state === 'failed'
  if (!said && !waits && state !== 'waiting') return null
  return (
    <div className="exp-listen">
      {state === 'waiting' && (
        <p className="exp-article-problem" role="status">
          Transcribing…
        </p>
      )}
      {said && <p className="exp-article-problem">{said}</p>}
      {waits && (
        <Button disabled={asking} onClick={ask}>
          {`${state === 'ask' ? 'Transcribe' : 'Try again'}${price(costUsd)}`}
        </Button>
      )}
      {error && (
        <p className="exp-article-problem" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
