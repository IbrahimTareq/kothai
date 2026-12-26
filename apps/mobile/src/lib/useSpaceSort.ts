// "Sort my saves": the press, how far it is, and its Undo. It runs on the server
// for a minute or more, so leaving the screen or the app does not stop it.
import type { SpaceSort } from '@kothai/api'
import { stillNews } from '@kothai/api/spaces'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router/react-navigation'
import { useEffect, useRef, useState } from 'react'
import { useNotice } from '../ui/Notice'
import { useAccount } from './account'
import { haptics } from './haptics'

const KEY = ['space-sort']
const LOOK_MS = 2000

export function useSpaceSort() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const focused = useIsFocused()
  // An extra: a server from before it answers 405, and nothing is said.
  const { data: sort } = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.spaceSort()).sort,
    enabled: focused,
    staleTime: 0,
    retry: false,
    refetchInterval: q => (q.state.data?.state === 'running' ? LOOK_MS : false),
  })
  const [dismissed, setDismissed] = useState('')
  const running = sort?.state === 'running'
  const was = useRef(false)
  // Saves went into spaces while it ran.
  useEffect(() => {
    if (was.current && !running) client.invalidateQueries({ queryKey: ['spaces'] })
    was.current = running
  }, [running, client])

  const options = {
    onSuccess: ({ sort: now }: { sort: SpaceSort | null }) => client.setQueryData(KEY, now),
    onError: (e: Error) => say(e.message),
  }
  const start = useMutation({ mutationFn: () => api.sortSpaces(), ...options })
  const undo = useMutation({
    mutationFn: () => api.undoSpaceSort(),
    ...options,
    onSuccess: answer => {
      haptics.success()
      options.onSuccess(answer)
      for (const key of ['spaces', 'items']) client.invalidateQueries({ queryKey: [key] })
    },
  })
  const shown = sort && (running || (stillNews(sort) && sort.at !== dismissed)) ? sort : null
  return { sort: shown, running, start, undo, dismiss: () => setDismissed(sort?.at ?? '') }
}
