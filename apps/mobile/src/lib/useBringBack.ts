// The week's three old saves, where a pile of Declutter ends. They were above
// Everything, where one goes to find something. An extra: a server from before
// it answers 404, one out of reach nothing, and either way there is no row and
// nothing is said.
import type { BringBack } from '@kothai/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useNotice } from '../ui/Notice'
import { useAccount } from './account'

const KEY = ['bring-back']

// `loaded`: not before the library has, or an app opened out of reach of its
// server went without the row until it was restarted.
export function useBringBack(loaded: boolean) {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.bringBack(), enabled: loaded, retry: false })
  // Left open over Monday, it shows the new week once it is looked at again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') client.invalidateQueries({ queryKey: KEY })
    })
    return () => sub.remove()
  }, [client])
  const hide = async () => {
    if (!data) return
    // An answer from before it was hidden would bring it back.
    await client.cancelQueries({ queryKey: KEY })
    client.setQueryData<BringBack>(KEY, { ...data, picks: [] })
    try {
      await api.hideBringBack(data.week)
      // Nor one asked for while that was on its way.
      await client.cancelQueries({ queryKey: KEY })
    } catch (e) {
      client.setQueryData(KEY, data)
      say(`Not hidden. ${e instanceof Error ? e.message : ''}`)
    }
  }
  return { picks: data?.picks ?? [], hide }
}
