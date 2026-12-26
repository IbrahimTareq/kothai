// "Sort my saves": the press, how far it is, and its Undo. It runs on the server
// for a minute or more, so leaving the screen or the app does not stop it.
import type { SortNow, Space, SpaceSort } from '@kothai/api'
import { stillNews } from '@kothai/api/spaces'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useIsFocused } from 'expo-router/react-navigation'
import { useEffect, useRef, useState } from 'react'
import { useNotice } from '../ui/Notice'
import { useAccount } from './account'
import { LOOK_MS } from './deal'
import { haptics } from './haptics'
import { pictureSource } from './picture'

const KEY = ['space-sort']
const PICTURES_MS = 1500 // to wait for them at the most

// The pictures the new spaces will show, or each grew out of the deal as grey cards.
async function loadPictures(at: Parameters<typeof pictureSource>[0], spaces: Space[]) {
  const sources = spaces.flatMap(s => s.covers.flatMap(i => pictureSource(at, i.thumb) ?? []))
  if (!sources.length) return
  const got = Image.prefetch(
    sources.map(s => s.uri),
    { headers: sources[0].headers, cachePolicy: 'memory-disk' },
  )
  await Promise.race([got, new Promise(r => setTimeout(r, PICTURES_MS))])
}

/** `beforeEnd`: the deal is still drawn, and the spaces it made are here. */
export function useSpaceSort(beforeEnd: () => void) {
  const { api, at } = useAccount()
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
  // What it last said of its spaces, kept until the real ones have come: let go of
  // sooner, the page was empty in between.
  const [now, setNow] = useState<SortNow>()
  if (running && sort.now && sort.now !== now) setNow(sort.now)
  const end = useRef(beforeEnd)
  end.current = beforeEnd
  const filed = sort?.state === 'done' && sort.spaces.length > 0
  useEffect(() => {
    if (was.current && !running) {
      const loaded = client.invalidateQueries({ queryKey: ['spaces'] })
      const made = new Set(filed ? sort.spaces.map(s => s.id) : [])
      const pictures = async () => {
        const spaces = client.getQueryData<Space[]>(['spaces']) ?? []
        if (at)
          await loadPictures(
            at,
            spaces.filter(s => made.has(s.id)),
          )
      }
      if (made.size)
        loaded.then(pictures).finally(() => {
          end.current()
          haptics.success()
          setNow(undefined)
        })
      else setNow(undefined)
    }
    was.current = running
  }, [running, filed, client])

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
  return { sort: shown, now, running, start, undo, dismiss: () => setDismissed(sort?.at ?? '') }
}
