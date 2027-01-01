// What the Settings pages read from the server and change on it. Asked again each
// time a page is looked at: any of it can be changed on the web meanwhile.
import type { Body } from '@kothai/api/requests'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router/react-navigation'
import { useNotice } from '../ui/Notice'
import { type Api, useAccount } from './account'

function useAsked<T>(key: string, ask: (api: Api) => Promise<T>) {
  const { api } = useAccount()
  return useQuery({ queryKey: [key], queryFn: () => ask(api), enabled: useIsFocused(), staleTime: 0 })
}

/** False for someone the owner invited: the server refuses them its AI settings and
 * backups, and emptying the trash. A server from before invitations does not say. */
export function useIsOwner() {
  const { data } = useAsked('status', api => api.status())
  return (data as Partial<typeof data>)?.account?.owner !== false
}
export const useSettings = () => useAsked('settings', api => api.settings())
export const useBackups = () => useAsked('backups', api => api.backups())
export const useKeys = () => useAsked('keys', api => api.keys())
export const useUsage = () => useAsked('usage', api => api.usage())

export function useJobs() {
  const { api } = useAccount()
  const { data } = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.jobs(),
    enabled: useIsFocused(),
    staleTime: 0,
    refetchInterval: ({ state: { data } }) => (data && data.waiting + data.running > 0 ? 3000 : false),
  })
  return data
}

const WORK = {
  retry: (api: Api) => api.retryJobs(),
  read: (api: Api) => api.readSaved(),
  old: (api: Api) => api.readSaved(true),
  retag: (api: Api) => api.relabelAll(),
}
/** Sets the AI to work on what is saved. */
export function useWork() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  return useMutation({
    mutationFn: async (what: keyof typeof WORK) => {
      await WORK[what](api)
    },
    onError: e => say(e.message),
    onSettled: () => client.invalidateQueries({ queryKey: ['jobs'] }),
  })
}

export function useSetBackups() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  return useMutation({
    mutationFn: (change: Body<'backups'>) => api.setBackups(change),
    onSuccess: now => client.setQueryData(['backups'], now),
    onError: e => say(`Not changed. ${e.message}`),
  })
}
