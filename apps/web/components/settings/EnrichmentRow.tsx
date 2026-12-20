// Settings row for background work (apps/server/core/db/jobs.ts): how much is
// left, what failed and can be tried again, and how many items were saved
// before there was an AI model to read them.
//
// It replaced a banner that appeared only right after a role was switched on.
// Notes an endpoint outage left on their heuristic titles never raised it, so
// nothing on screen said they were still owed a pass.
import { useEffect, useState } from 'react'
import { SettingsRow, RowStatus } from './SettingsRow'
import { API, apiError } from '../../data/api'
import { workStatus } from '../../domain/workStatus'
import type { WorkProgress } from '../../types'
import { Button } from '../../ui/Button'

// Polled only while a run is going. An idle queue changes only when something
// queues work, and Settings says so by bumping `nudge`.
const POLL_MS = 3000

export function EnrichmentRow({ nudge }: { nudge: number }) {
  const [p, setP] = useState<WorkProgress | null>(null)
  const [tick, setTick] = useState(0)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () =>
      API.backlog()
        .then(next => {
          if (!live) return
          setP(next)
          setError(null)
          if (next.waiting + next.running > 0) timer = setTimeout(read, POLL_MS)
        })
        .catch(e => {
          if (!live) return
          // Polling stops here, so a kept "Working: 3 left" would sit frozen
          // under the error as if the run were still being watched.
          setP(null)
          setError(apiError(e, 'Could not read the background work — is the server reachable?'))
        })
    read()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [nudge, tick])

  const start = async (what: () => Promise<unknown>) => {
    setStarting(true)
    setError(null)
    try {
      await what()
      setTick(t => t + 1)
    } catch (e) {
      setError(apiError(e, "Couldn't start that — check the server and try again."))
    }
    setStarting(false)
  }

  return (
    <SettingsRow
      title="Enrichment"
      desc={
        <>
          After a save, Kothai fetches the page, has your AI models title and tag it, and makes it searchable, all in
          the background. Anything saved before you connected a model waits for you to say so.
        </>
      }
      action={
        p &&
        p.failed + p.count > 0 && (
          <>
            {p.failed > 0 && (
              <Button onClick={() => start(API.retryFailed)} disabled={starting}>
                Try failed again
              </Button>
            )}
            {p.count > 0 && (
              <Button tone="solid" onClick={() => start(API.enrichBacklog)} disabled={starting}>
                {starting ? 'Starting…' : 'Read them now'}
              </Button>
            )}
          </>
        )
      }
    >
      {p && <RowStatus>{workStatus(p)}</RowStatus>}
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </SettingsRow>
  )
}
