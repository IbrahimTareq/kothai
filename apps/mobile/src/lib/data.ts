// Everything the screens read from the server and change on it.
import { ApiRequestError, type Found, type Item, type ItemDetail, type ItemsQuery, type Space } from '@kothai/api'
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query'
import { useIsFocused } from 'expo-router/react-navigation'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { useNotice } from '../ui/Notice'
import { useAccount } from './account'
import { applyChanges, dropItem, pollDelay, replaceItem, similarBelow, type Pages } from './changes'
import { sitting, START } from './deck'
import { saves, toEach } from './pick'

type Query = Pick<ItemsQuery, 'q' | 'type' | 'source' | 'when' | 'tag' | 'space'>
type ListData = InfiniteData<Awaited<ReturnType<ReturnType<typeof useAccount>['api']['items']>>, string | undefined>
const PAGE_SIZE = 60
const DELETE = 'delete-item'

// Every list of cards, similar ones too: kept as one page, they take the same edits.
const LISTS = {
  predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] === 'items' || q.queryKey[0] === 'similar',
}
const editLists = (client: QueryClient, edit: (p: Pages) => Pages) =>
  client.setQueriesData<Pages>(LISTS, data => data && edit(data))

function useActive() {
  const [active, setActive] = useState(AppState.currentState !== 'background')
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setActive(s === 'active'))
    return () => sub.remove()
  }, [])
  return active
}

function useItemPages(query: Query | undefined, enabled = true) {
  const { api } = useAccount()
  return useInfiniteQuery({
    queryKey: ['items', query],
    enabled,
    queryFn: ({ pageParam }) => api.items({ ...query, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next ?? undefined,
    // The last results stay up while a new search is on its way.
    placeholderData: before => before,
  })
}

// What the filter sheet offers, and how many saves it would show as it stands.
export function useChoices(query: Query, find: string, open: boolean) {
  const { api } = useAccount()
  return useQuery({
    queryKey: ['choices', query, find],
    enabled: open,
    staleTime: 0,
    queryFn: async () => {
      const { first } = await api.items({ ...query, ...(find ? { find } : {}), choices: 1, limit: 1 })
      // A server from before dates and tags has kinds and sources, and no more.
      return { total: first?.total ?? 0, choices: first?.choices ?? { ...first!.facets, when: {}, tags: [] } }
    },
    // The counts change under the finger, and the sheet must not.
    placeholderData: before => before,
  })
}

// The saves beside an opened one, in the order of the list it was opened from.
// Never asks for that list, only for more of it: it is up behind the save.
export function useBeside(id: string, list?: string) {
  // An answer's saves come as they are (ui/Shown.tsx): no list holds them.
  const { ids: shown, ...query }: Query & { ids?: string[] } = list ? JSON.parse(list) : {}
  const { data, hasNextPage, isFetching, fetchNextPage } = useItemPages(list ? query : undefined, false)
  const ids = shown ?? data?.pages.flatMap(p => p.items.map(i => i.id)) ?? []
  const at = ids.indexOf(id)
  const more = !shown && at >= 0 && at >= ids.length - 3 && hasNextPage && !isFetching
  useEffect(() => {
    if (more) fetchNextPage()
  }, [more, fetchNextPage])
  // Opened from a link or an answer, or gone from its list: it is on its own.
  return at < 0 ? { ids: [id], at: 0 } : { ids, at }
}

export function useItems(query: Query) {
  const { api } = useAccount()
  const client = useQueryClient()
  const key = ['items', query]
  const list = useItemPages(query)
  // What a search means, beside what it says: its own request, so the exact
  // matches never wait for it. One page, shaped as the list's, so edits and
  // the changes feed reach its cards the same way.
  const similar = useQuery({
    queryKey: ['similar', query],
    enabled: !!query.q,
    // A failure settles at once, as on the web: retried, the wall held off
    // "Nothing found" through every retry of a request that only adds to it.
    retry: false,
    queryFn: async (): Promise<Pages> => ({
      pages: [{ ...(await api.similar(query)), next: null }],
      pageParams: [null],
    }),
  })
  const focused = useIsFocused()
  const active = useActive()
  const ready = list.isSuccess && !list.isPlaceholderData
  const id = JSON.stringify(key)
  // Asks what changed for as long as the list is looked at, whether or not
  // anything is pending: a save from the share sheet or another device arrives
  // on a list where nothing was.
  useEffect(() => {
    if (!focused || !active || !ready) return
    let timer: ReturnType<typeof setTimeout>
    let live = true
    const read = () => client.getQueryData<ListData>(JSON.parse(id))
    const tick = async () => {
      const since = read()?.pages[0]?.first?.since
      try {
        if (since !== undefined) {
          const d = await api.changes(since)
          if (!live) return
          const now = read()
          // Restored or wiped elsewhere: nothing held here can be trusted.
          if (d.resync) await client.resetQueries()
          // Refetched meanwhile, so it already carries these.
          else if (now?.pages[0]?.first?.since === since) {
            const { data, ask } = applyChanges(
              now,
              d,
              !query.q && !query.type && !query.source && !query.when && !query.tag && !query.space,
            )
            client.setQueryData(JSON.parse(id), data)
            // Changed or deleted, never added: only the server says what is similar.
            client.setQueryData<Pages>(['similar', query], s => s && applyChanges(s, d, false).data)
            if (ask) await client.invalidateQueries({ queryKey: JSON.parse(id) })
            if (d.spacesChanged) await client.invalidateQueries({ queryKey: ['spaces'] })
          }
        }
      } catch (e) {
        // Asked outside the cache, whose errors are what signs the phone out
        // (_layout.tsx): swallowed here, a removed key left the old list up.
        if (e instanceof ApiRequestError && e.status === 401) client.invalidateQueries({ queryKey: JSON.parse(id) })
        // Anything else: the next one asks from the same place.
      }
      if (live) timer = setTimeout(tick, pollDelay(read()))
    }
    timer = setTimeout(tick, 300)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // `id` is the query, by value. `api` is a new object each render over the
    // same server and key, and would restart the timer every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, active, ready, id])

  const [pulling, setPulling] = useState(false)
  const items = list.data?.pages.flatMap(p => p.items) ?? []
  return {
    ...list,
    query,
    items,
    similar: similarBelow(items, ready && !list.hasNextPage, similar.data?.pages[0].items),
    // Out, with nothing exact: the wall cannot yet say nothing matches.
    similarPending: similar.isLoading,
    // Try again asks for similar again too, if it was lost with the list.
    refetch: () => {
      if (similar.isError) similar.refetch()
      return list.refetch()
    },
    first: list.data?.pages[0]?.first,
    pulling,
    pull: async () => {
      setPulling(true)
      // Only the top page is asked for again, not every page scrolled through.
      client.setQueryData<ListData>(key, d => d && { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) })
      await Promise.all([
        list.refetch(),
        client.invalidateQueries({ queryKey: ['spaces'] }),
        client.invalidateQueries({ queryKey: ['bring-back'] }),
      ])
      setPulling(false)
    },
  }
}

// `passages`: with every passage it has, for a citation to find its own in.
// Asked only then, and kept apart: every other open would carry them, an
// article's roughly its text again.
export function useItem(id: string, passages = false) {
  const { api } = useAccount()
  const client = useQueryClient()
  return useQuery({
    queryKey: passages ? ['item', id, 'passages'] : ['item', id],
    queryFn: async () => (await api.item(id, passages)).item as Item & Partial<ItemDetail>,
    // The card that was tapped, until the whole item is here. Opened at a
    // citation, the save as last fetched whole, if it was: its text, not a
    // skeleton, while the passages come.
    placeholderData: () => {
      const whole = passages ? client.getQueryData<Item & Partial<ItemDetail>>(['item', id]) : undefined
      if (whole) return whole
      for (const [, data] of client.getQueriesData<Pages>(LISTS))
        for (const p of data?.pages ?? []) for (const i of p.items) if (i.id === id) return i
    },
    // Transcribing takes minutes, and changes nothing on the card meanwhile.
    refetchInterval: ({ state: { data } }) => (data?.pending || data?.audio?.state === 'waiting' ? 3000 : false),
  })
}

export function useItemActions(id: string) {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const keep = (item: ItemDetail) => {
    client.setQueryData(['item', id], item)
    // An edit answers without passages: the cited copy keeps its own.
    client.setQueryData<ItemDetail>(['item', id, 'passages'], had => had && { ...item, passages: had.passages })
    // Its passages are where it can be cited; a list item's are what an answer
    // was given.
    editLists(client, d => replaceItem(d, { ...item, passages: undefined }))
  }
  const update = useMutation({
    mutationFn: (patch: { tags?: string[]; note?: string }) => api.updateItem(id, patch),
    onSuccess: ({ item }) => {
      keep(item)
      // Spaces collect by tag.
      client.invalidateQueries({ queryKey: ['spaces'] })
    },
  })
  // The card says it is on its way (`pending`), which is what asks again for it.
  const look = useMutation({
    mutationFn: async () => (await api.look(id)).item,
    onSuccess: keep,
    onError: e => say(e.message),
  })
  // Its page or post fetched again, and read as a new save is.
  const reread = useMutation({
    mutationFn: async () => (await api.rereadItem(id)).item,
    onSuccess: keep, // and the card itself says it is being read
    onError: e => say(`Not read again. ${e.message}`),
  })
  const transcribe = useMutation({ mutationFn: () => api.transcribe(id), onSuccess: ({ item }) => keep(item) })
  const slides = useMutation({ mutationFn: () => api.loadSlides(id), onSuccess: ({ item }) => keep(item) })
  const remove = useMutation({
    mutationKey: [DELETE, id],
    mutationFn: () => api.deleteItem(id),
    onSuccess: () => {
      editLists(client, d => dropItem(d, id))
      client.invalidateQueries({ queryKey: ['spaces'] })
      client.invalidateQueries({ queryKey: ['bring-back'] })
      say('Deleted')
    },
    onError: e => say(`Not deleted. ${e.message}`),
  })
  // A find that is wrong, off the card at once. Undo waits for the removal to
  // land, or the two could arrive the other way round.
  const show = (edit: (finds: Found[]) => Found[]) => {
    const off = <T extends Pick<Item, 'id' | 'found'>>(i: T): T =>
      i.id === id ? { ...i, found: edit(i.found ?? []) } : i
    for (const key of [
      ['item', id],
      ['item', id, 'passages'],
    ])
      client.setQueryData<ItemDetail>(key, had => had && off(had))
    editLists(client, d => ({ ...d, pages: d.pages.map(p => ({ ...p, items: p.items.map(off) })) }))
  }
  // An answer the server read before the removal would put it back: those on
  // their way are dropped before it is taken off, and again once it has landed.
  const takeOff = async (find: Found) => {
    await client.cancelQueries({ queryKey: ['item', id] })
    show(finds => finds.filter(f => f.id !== find.id))
  }
  const removeFind = (find: Found) => {
    const removed = async () => {
      await takeOff(find)
      try {
        await api.removeFound(id, find.id)
        await takeOff(find)
        return true
      } catch (e) {
        // What the server holds, not the list as it was: another may have gone since.
        api.item(id).then(
          ({ item }) => keep(item),
          () => show(finds => [...finds, find]),
        )
        say(`Not removed. ${e instanceof Error ? e.message : ''}`)
        return false
      }
    }
    const gone = removed()
    say(`Removed ${find.name}`, async () => {
      if (!(await gone)) return
      await api.restoreFound(id, find.id).then(
        ({ item }) => keep(item),
        e => say(`Not put back. ${e.message}`),
      )
    })
  }
  return { update, slides, transcribe, look, reread, remove, removeFind }
}

// One change made to several saves. Each answers those it could not be made to.
export function useManyActions() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const [busy, setBusy] = useState(false)
  const run = async (
    ids: string[],
    change: (id: string) => Promise<unknown>,
    did: (n: string) => string,
    not: string,
  ) => {
    setBusy(true)
    const failed = await toEach(ids, change)
    setBusy(false)
    const done = ids.length - failed.length
    say([done && did(saves(done)), failed.length && `${saves(failed.length)} ${not}`].filter(Boolean).join('. '))
    client.invalidateQueries({ queryKey: ['spaces'] })
    return failed
  }
  return {
    busy,
    remove: async (ids: string[]) => {
      const failed = await run(
        ids,
        id => api.deleteItem(id),
        n => `Deleted ${n}`,
        'not deleted',
      )
      for (const id of ids) if (!failed.includes(id)) editLists(client, d => dropItem(d, id))
      client.invalidateQueries({ queryKey: ['bring-back'] })
      return failed
    },
    put: async (ids: string[], space: Space) => {
      const failed = await run(
        ids,
        id => api.addToSpace(space.id, id),
        n => `Added ${n} to ${space.name}`,
        'not added',
      )
      client.invalidateQueries({ queryKey: ['items', { space: space.id }] })
      return failed
    },
  }
}

// Whether this server can deal piles: one a release behind answers 404. Asked
// once a connection, and not before the library has loaded, or an app opened
// out of reach of its server went without the button until it was restarted.
export function useHasPiles(loaded: boolean) {
  const { api } = useAccount()
  return useQuery({
    queryKey: ['has-piles'],
    queryFn: async () => !!(await api.nextPile()),
    enabled: loaded,
    staleTime: Infinity,
    gcTime: Infinity,
    retryOnMount: false,
  }).isSuccess
}

// The leaving of each connection's last sitting, whose swipes may still be on
// their way: come back at once, its cards were dealt again.
const leaving = new WeakMap<QueryClient, Promise<void>>()

export function usePile() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const [now, setNow] = useState(START)
  const [pile] = useState(() => {
    // Asked outside the cache, whose errors are what signs the phone out: a
    // list asked again gets the same 401 where that is seen.
    const watched = <T>(answer: Promise<T>) =>
      answer.catch(e => {
        if (e instanceof ApiRequestError && e.status === 401) client.invalidateQueries({ queryKey: ['items'] })
        throw e
      })
    return sitting(
      {
        nextPile: (topic, signal) => watched(api.nextPile(topic, signal)),
        declutter: (req, signal) => watched(api.declutter(req, signal)),
        undoDeclutter: (req, signal) => watched(api.undoDeclutter(req, signal)),
      },
      say,
      setNow,
    )
  })
  useEffect(() => {
    pile.start(leaving.get(client))
    // Deleted on the item screen, opened from a card.
    const stop = client.getMutationCache().subscribe(({ mutation }) => {
      const [what, id] = mutation?.options.mutationKey ?? []
      if (what === DELETE && mutation?.state.status === 'success') pile.drop(String(id))
    })
    return () => {
      const left = pile.leave()
      leaving.set(client, left)
      // Not left to the changes feed: applyChanges does not ask a filtered list
      // about a save that comes back from the trash.
      void left.then(() => {
        // Not before: a save deleted from Everything meanwhile was restored by
        // the last take-back.
        stop()
        client.invalidateQueries({ queryKey: ['items'] })
        client.invalidateQueries({ queryKey: ['spaces'] })
        client.invalidateQueries({ queryKey: ['bring-back'] })
      })
    }
  }, [pile, client])
  return { ...now, ...pile }
}

export function useSpaces() {
  const { api } = useAccount()
  return useQuery({ queryKey: ['spaces'], queryFn: async () => (await api.spaces()).spaces })
}

export function useSpaceActions() {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const onError = (e: Error) => say(e.message)
  const membership = useMutation({
    mutationFn: ({ space, item, on }: { space: string; item: string; on: boolean }) =>
      on ? api.addToSpace(space, item) : api.removeFromSpace(space, item),
    onSuccess: ({ space }) => {
      client.setQueryData<Space[]>(['spaces'], all => all?.map(s => (s.id === space.id ? space : s)))
      client.invalidateQueries({ queryKey: ['items', { space: space.id }] })
    },
    onError,
  })
  const create = useMutation({
    mutationFn: (req: { name: string; parentId?: string }) => api.createSpace(req),
    onSuccess: () => client.invalidateQueries({ queryKey: ['spaces'] }),
    onError,
  })
  // Whether Kothai sorts new saves into it. Shown at once, and put back if it failed.
  const put = (id: string, on: boolean) =>
    client.setQueryData<Space[]>(['spaces'], all => all?.map(s => (s.id === id ? { ...s, auto: on } : s)))
  const auto = useMutation({
    mutationFn: ({ space, auto }: { space: string; auto: boolean }) => api.updateSpace(space, { auto }),
    onMutate: ({ space, auto }) => put(space, auto),
    onError: (e: Error, { space, auto }) => {
      put(space, !auto)
      onError(e)
    },
  })
  return { membership, create, auto }
}

// `item`: only the chats about that save.
export function useChats(item?: string) {
  const { api } = useAccount()
  return useInfiniteQuery({
    queryKey: item ? ['chats', item] : ['chats'],
    queryFn: ({ pageParam }) => api.chats({ cursor: pageParam, limit: 30, item }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next ?? undefined,
  })
}

// What was deleted, newest first. Asked again each time it is looked at: what
// goes in comes from every other screen and device.
export function useTrash(looking = true) {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const list = useQuery({
    queryKey: ['trash'],
    enabled: looking,
    staleTime: 0,
    queryFn: async () => (await api.trash()).items,
  })
  const settled = () => client.invalidateQueries({ queryKey: ['trash'] })
  const restore = useMutation({
    mutationFn: (id: string) => api.restoreFromTrash(id),
    onSuccess: () => {
      say('Restored')
      // Not left to the changes feed, as after a pile (usePile).
      for (const key of ['items', 'spaces', 'bring-back']) client.invalidateQueries({ queryKey: [key] })
    },
    onError: e => say(`Not restored. ${e.message}`),
    // Failed too: it may have been restored or emptied on another device.
    onSettled: settled,
  })
  const empty = useMutation({
    mutationFn: (through: string) => api.emptyTrash(through),
    onSuccess: ({ deleted }) =>
      say(`Deleted ${deleted === 1 ? '1 save' : `${deleted.toLocaleString('en')} saves`} for good`),
    onError: e => say(`Not emptied. ${e.message}`),
    onSettled: settled,
  })
  return { data: list.data, error: list.error, refetch: list.refetch, restore, empty }
}

// How the library stands, for Settings. Each arrives by itself, and one that
// fails leaves its line blank.
export function useStanding(looking: boolean) {
  const { api } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const ask = { enabled: looking, staleTime: 0 }
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.settings(), ...ask })
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => api.backups(), ...ask })
  const jobs = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.jobs(),
    ...ask,
    refetchInterval: ({ state: { data } }) => (data && data.waiting + data.running > 0 ? 3000 : false),
  })
  const start = useMutation({
    mutationFn: async (what: 'retry' | 'read' | 'old') => {
      await (what === 'retry' ? api.retryJobs() : api.readSaved(what === 'old'))
    },
    onError: e => say(e.message),
    onSettled: () => client.invalidateQueries({ queryKey: ['jobs'] }),
  })
  return { settings: settings.data, backups: backups.data, jobs: jobs.data, start }
}
