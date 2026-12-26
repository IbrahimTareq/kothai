// "Sort my saves": the press, how far it is, and its Undo. It runs on the server
// for a minute or more, so leaving the page does not stop it.
import { useCallback, useEffect, useState } from 'react'
import type { SpaceSort } from '@kothai/api'
import { stillNews } from '@kothai/api/spaces'
import { API } from './api'

const LOOK_MS = 2000
const DISMISSED = 'kothai-sort-dismissed' // the `at` of the last one put away

// `onMoved`: saves went into spaces, or came out again.
export function useSpaceSort(onMoved: () => void) {
  const [sort, setSort] = useState<SpaceSort | null>(null)
  const [problem, setProblem] = useState('')
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED))
  const running = sort?.state === 'running'

  const look = useCallback(async () => {
    const { sort: now } = await API.spaceSort()
    setSort(now)
    return now
  }, [])
  // An extra on the page: when it cannot be loaded, nothing is said. One that
  // ended while the page was away moved saves the app has not heard of.
  useEffect(() => {
    look().then(
      now => now && now.state !== 'running' && stillNews(now) && onMoved(),
      () => {},
    )
  }, [look, onMoved])
  useEffect(() => {
    if (!running) return
    const timer = setInterval(
      () =>
        look().then(
          now => now?.state !== 'running' && onMoved(),
          () => {}, // asked again in a moment
        ),
      LOOK_MS,
    )
    return () => clearInterval(timer)
  }, [running, look, onMoved])

  const ask = async (send: () => Promise<{ sort: SpaceSort | null }>) => {
    setProblem('')
    try {
      const { sort: now } = await send()
      setSort(now)
      return true
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  const shown = sort && (running || (stillNews(sort) && sort.at !== dismissed)) ? sort : null
  return {
    sort: shown,
    running,
    problem,
    start: () => ask(API.sortSpaces),
    undo: async () => {
      if (await ask(API.undoSpaceSort)) onMoved()
    },
    dismiss: () => {
      setProblem('')
      if (!sort) return
      localStorage.setItem(DISMISSED, sort.at)
      setDismissed(sort.at)
    },
  }
}
