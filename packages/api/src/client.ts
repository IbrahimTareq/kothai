import type { BringBack } from './bring-back.ts'
import { readAnswer } from './ask.ts'
import type { AskListener } from './ask.ts'
import type { Body } from './requests.ts'
import type {
  Answer,
  ApiError,
  Backups,
  Changes,
  Chat,
  ChatsPage,
  ChatSummary,
  ImportResult,
  Info,
  ItemDetail,
  ItemsPage,
  ItemsQuery,
  SimilarPage,
  Key,
  Jobs,
  NewKey,
  PhoneCode,
  Pile,
  RestoreResult,
  Saved,
  Space,
  TrashedItem,
  Usage,
  WipeResult,
} from './types.ts'
import type { Members, NewInvite } from './members.ts'
import type { SpaceSort } from './space-sort.ts'
import type { Connected, Settings, Status } from './ai.ts'

export class ApiRequestError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
  }
}

type OneItem = { item: ItemDetail }
const saveHeaders = (clientId?: string): Record<string, string> => (clientId ? { 'x-kothai-client-id': clientId } : {})
type OneSpace = { space: Space }
type OneSort = { sort: SpaceSort | null }
const at = encodeURIComponent

interface CallOptions {
  query?: Record<string, string | number | undefined>
  body?: unknown // a Blob goes as it is, anything else as JSON
  accept?: string
  signal?: AbortSignal
  keepalive?: boolean
  headers?: Record<string, string>
}

// Only global fetch, URL and URLSearchParams: this runs in the browser and in
// React Native, where node: imports crash at bundle time. `fetch` is injectable
// because Expo's global fetch cannot stream; the app passes `expo/fetch`.
export function createClient(opts: { baseUrl: string; token?: string; fetch?: typeof globalThis.fetch }) {
  const base = `${opts.baseUrl.replace(/\/+$/, '')}/api/v1`

  async function send(method: string, path: string, o: CallOptions): Promise<Response> {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) qs.set(k, String(v))
    const headers: Record<string, string> = { ...o.headers }
    if (opts.token) headers.authorization = `Bearer ${opts.token}`
    if (o.accept) headers.accept = o.accept
    const file = typeof Blob !== 'undefined' && o.body instanceof Blob
    // On every change, body or not. Neither type is CORS-safelisted, so a browser
    // asks first before sending one from another site, and the server refuses a
    // change without one (apps/server/router.ts): that closes the hole
    // SameSite=Lax leaves open between ports on localhost.
    if (method !== 'GET') headers['content-type'] = file ? 'application/octet-stream' : 'application/json'
    // toString(), not qs.size: older React Native URLSearchParams polyfills lack
    // size, and `undefined` would silently drop every query string.
    const q = qs.toString()
    try {
      return await (opts.fetch ?? fetch)(`${base}${path}${q ? `?${q}` : ''}`, {
        method,
        headers,
        ...(o.body === undefined ? {} : { body: file ? (o.body as Blob) : JSON.stringify(o.body) }),
        ...(o.signal ? { signal: o.signal } : {}),
        ...(o.keepalive ? { keepalive: true } : {}),
      })
    } catch (e) {
      throw new ApiRequestError(0, 'network', e instanceof Error ? e.message : 'network error')
    }
  }

  async function read<T>(res: Response): Promise<T> {
    // A proxy's HTML error page is not the contract's { error, code }; report it
    // as a network failure rather than letting JSON.parse's SyntaxError escape.
    let parsed: unknown
    try {
      parsed = await res.json()
    } catch {
      throw new ApiRequestError(res.status, 'network', `unreadable response (${res.status})`)
    }
    if (!res.ok) {
      const e = parsed as Partial<ApiError> | null
      throw new ApiRequestError(res.status, e?.code ?? 'network', e?.error ?? `request failed (${res.status})`)
    }
    return parsed as T
  }
  const call = async <T>(method: string, path: string, o: CallOptions = {}) => read<T>(await send(method, path, o))
  const get = <T>(path: string, query?: CallOptions['query']) => call<T>('GET', path, { query })
  const post = <T>(path: string, body?: unknown) => call<T>('POST', path, { body })
  const del = <T>(path: string, body?: unknown) => call<T>('DELETE', path, { body })

  return {
    info: () => get<Info>('/info'),

    items: (query: ItemsQuery = {}) => get<ItemsPage>('/items', { ...query }),
    similar: (query: Pick<ItemsQuery, 'q' | 'type' | 'source' | 'space' | 'exclude'>) =>
      get<SimilarPage>('/items/similar', { ...query }),
    // `passages`: with every passage it has, and where (ItemDetail.passages).
    item: (id: string, passages = false) => get<OneItem>(`/items/${at(id)}`, passages ? { passages: 1 } : undefined),
    // A link or a note. Sent again with the same `clientId` (a retry after a
    // timeout), it answers with the first item instead of saving a second.
    // `item` comes back only to a caller that may read the library.
    saveItem: (req: Body<'saveItem'>, clientId?: string) =>
      call<Saved>('POST', '/items', { body: req, headers: saveHeaders(clientId) }),
    // An image or a PDF, as the body itself. `name` only titles the card.
    saveFile: (file: Blob, name: string, clientId?: string) =>
      call<Saved>('POST', '/items', {
        body: file,
        headers: { 'x-kothai-filename': encodeURIComponent(name), ...saveHeaders(clientId) },
      }),
    updateItem: (id: string, patch: Body<'updateItem'>) => call<OneItem>('PATCH', `/items/${at(id)}`, { body: patch }),
    // keepalive: a delete held for Undo is sent as the page closes.
    deleteItem: (id: string) => call<{ ok: true }>('DELETE', `/items/${at(id)}`, { keepalive: true }),
    // Labels it again, discarding its current tags.
    relabelItem: (id: string) => post<OneItem>(`/items/${at(id)}/relabel`),
    // Fetches it again too, and reads it as a new save. Keeps tags a person chose.
    rereadItem: (id: string) => call<OneItem>('POST', `/items/${at(id)}/relabel`, { query: { afresh: 1 } }),
    // Transcribes an episode or an audio file that waits for a word (`audio.state`
    // is `ask` or `failed`). Asked twice, it is done once.
    transcribe: (id: string) => post<OneItem>(`/items/${at(id)}/transcribe`),
    // Fetches an Instagram post's slides, once. Answers with the item either
    // way: without slides if it was a single picture.
    // Has a model read a save's pictures for what they name. For one saved before
    // Kothai did, which it never does by itself: it costs.
    look: (id: string) => post<OneItem>(`/items/${at(id)}/look`),
    loadSlides: (id: string) => post<OneItem>(`/items/${at(id)}/slides`),
    // Both answer with the item: a new highlight takes in those it overlaps.
    addHighlight: (id: string, range: Body<'addHighlight'>) => post<OneItem>(`/items/${at(id)}/highlights`, range),
    removeHighlight: (id: string, hid: string) => del<OneItem>(`/items/${at(id)}/highlights/${at(hid)}`),
    // Both answer with the item. One removed stays away when the save is read again.
    removeFound: (id: string, find: number) => del<OneItem>(`/items/${at(id)}/found/${find}`),
    restoreFound: (id: string, find: number) => post<OneItem>(`/items/${at(id)}/found/${find}/restore`),
    changes: (since?: string) => get<Changes>('/changes', { since }),

    trash: () => get<{ items: TrashedItem[] }>('/trash'),
    restoreFromTrash: (id: string) => post<OneItem>(`/trash/${at(id)}/restore`),
    // Deletes for good what was put in it up to `through`, the newest `deletedAt`
    // the person was shown.
    emptyTrash: (through: string) => call<{ deleted: number }>('DELETE', '/trash', { query: { through } }),

    // A pile of old saves, or null when none is left. `after` is the topic just
    // shown, null for the pool, so that another comes up.
    // Aborting `signal` gives up on any of the three; the server may still have done it.
    nextPile: (after?: string | null, signal?: AbortSignal) =>
      call<{ pile: Pile | null }>('GET', '/declutter', { query: { after: after === null ? '' : after }, signal }),
    // Answers how things now stand: the ids kept, and those of `letGo` that are
    // in the trash. The same when sent again after a lost answer. A save that is
    // gone, or has gained a note, a highlight or a space since, is in neither.
    declutter: (req: Body<'declutter'>, signal?: AbortSignal) =>
      call<{ kept: string[]; letGo: string[] }>('POST', '/declutter', { body: req, signal }),
    // Takes the ids `declutter` answered (`keep` is its `kept`), not the ones it
    // was asked for. Those are only for an answer that was lost.
    undoDeclutter: (req: Body<'declutter'>, signal?: AbortSignal) =>
      call<{ ok: true }>('POST', '/declutter/undo', { body: req, signal }),
    // The week's three old saves worth another look, fewer when fewer fit.
    bringBack: () => get<BringBack>('/bring-back'),
    // `week` as `bringBack` gave it, so a row left open over Monday hides itself
    // and not the new one.
    hideBringBack: (week: string) => post<{ ok: true }>('/bring-back/hide', { week }),
    // The person opened it. Fetching an item does not say so.
    // `reading`: an old save, being read now for what it names. Ask for it again.
    markOpened: (id: string) => post<{ ok: true; reading?: boolean }>(`/items/${at(id)}/opened`),

    spaces: () => get<{ spaces: Space[] }>('/spaces'),
    createSpace: (req: Body<'createSpace'>) => post<OneSpace>('/spaces', req),
    updateSpace: (id: string, patch: Body<'updateSpace'>) =>
      call<OneSpace>('PATCH', `/spaces/${at(id)}`, { body: patch }),
    deleteSpace: (id: string) => del<{ ok: true }>(`/spaces/${at(id)}`),
    addToSpace: (id: string, itemId: string) => call<OneSpace>('PUT', `/spaces/${at(id)}/items/${at(itemId)}`),
    removeFromSpace: (id: string, itemId: string) => del<OneSpace>(`/spaces/${at(id)}/items/${at(itemId)}`),

    // Puts every save in a space, making the spaces: a minute or more, so ask how
    // it is going. Null before the first.
    sortSpaces: () => post<OneSort>('/spaces/sort'),
    spaceSort: () => get<OneSort>('/spaces/sort'),
    undoSpaceSort: () => post<OneSort>('/spaces/sort/undo'),

    // The answer arrives through `on` as it is written. A server that answers in
    // one piece (an empty library, a question about a picture) is heard the same
    // way. Aborting `signal` stops the model.
    ask: async (req: Body<'ask'>, on: AskListener, signal?: AbortSignal): Promise<{ chatId: string }> => {
      const res = await send('POST', '/ask', { body: req, accept: 'text/event-stream', signal })
      if (!res.ok || !res.body || !/text\/event-stream/.test(res.headers.get('content-type') ?? '')) {
        const whole = await read<Answer>(res)
        on.onSources?.(whole.sources, whole.show)
        on.onDelta?.(whole.answer)
        return { chatId: whole.chatId }
      }
      const { chatId, failure } = await readAnswer(res.body, on)
      if (failure) throw new ApiRequestError(res.status, failure.code ?? 'network', failure.error ?? 'Ask failed')
      return { chatId }
    },
    // Takes back what an answer says it filed (Shown.did).
    undoFiled: (id: string) => post<{ ok: true }>(`/ask/filed/${at(id)}/undo`),
    // `item`: only the chats about that save.
    chats: (o: { cursor?: string; limit?: number; item?: string } = {}) => get<ChatsPage>('/chats', o),
    chat: (id: string) => get<{ chat: Chat }>(`/chats/${at(id)}`),
    renameChat: (id: string, title: string) =>
      call<{ chat: Pick<ChatSummary, 'id' | 'title' | 'updatedAt'> }>('PATCH', `/chats/${at(id)}`, {
        body: { title } satisfies Body<'renameChat'>,
      }),
    deleteChat: (id: string) => del<{ ok: true }>(`/chats/${at(id)}`),

    status: () => get<Status>('/status'),
    settings: () => get<Settings>('/settings'),
    saveSettings: (patch: Body<'settings'>) =>
      call<{ ok: true; models: Settings['models'] }>('PATCH', '/settings', { body: patch }),
    // Finds out whose key it is, tries it once, saves it and picks its models.
    // Fails with `unknown_key` when it has to be told. With `role`, the service is
    // that role's own and the shared one is untouched.
    connectAi: (req: Body<'connectAi'>) => call<Connected>('PUT', '/settings/ai', { body: req }),
    findOllama: () => get<{ found: boolean }>('/settings/ai/ollama'),
    // Forgets the key, which leaves AI off. With `role`, only that role's
    // own service goes, and it is back on the shared one.
    disconnectAi: (req: Body<'disconnectAi'> = {}) => del<{ ok: true }>('/settings/ai', req),
    // A browser keeps the session as a cookie; a script should use a key instead.
    signIn: (req: Body<'signIn'>) => post<{ ok: true }>('/sessions', req),
    // For an app, which keeps a key and no cookie. A server from before `scope`
    // ignores it and answers a save key: check `key.scope`.
    signInForKey: (req: Body<'signIn'> & { keyName: string }) => post<NewKey>('/sessions', req),
    signOut: () => del<{ ok: true }>('/sessions/current'),
    // Signs out every other browser. Keys keep working.
    changePassword: (req: Body<'changePassword'>) => call<{ ok: true }>('PUT', '/account/password', { body: req }),
    // The owner's: who shares the library, and a one-time link to add someone.
    members: () => get<Members>('/members'),
    removeMember: (id: string) => del<{ ok: true }>(`/members/${at(id)}`),
    invite: () => post<NewInvite>('/invites'),
    cancelInvite: (id: string) => del<{ ok: true }>(`/invites/${at(id)}`),
    keys: () => get<Key[]>('/keys'),
    // Only this answer carries the key itself.
    createKey: (req: Body<'createKey'>) => post<NewKey>('/keys', req),
    removeKey: (id: string) => del<{ ok: true }>(`/keys/${at(id)}`),
    // For a signed-in browser to show a phone, which then swaps it for its key.
    newPhoneCode: () => post<PhoneCode>('/phone-codes'),
    usePhoneCode: (req: Body<'usePhoneCode'>) => post<NewKey>('/phone-codes/use', req),
    usage: () => get<Usage>('/usage'),

    jobs: () => get<Jobs>('/jobs'),
    retryJobs: () => post<{ retried: number }>('/jobs/retry'),
    // These items are on screen: fetch them first.
    prioritizeJobs: (ids: string[]) =>
      post<{ promoted: number }>('/jobs/prioritize', { ids } satisfies Body<'prioritize'>),
    // Labels the whole library again. Unlike readSaved, it redoes work that
    // already succeeded.
    relabelAll: () => post<{ queued: number }>('/jobs/relabel-all'),
    // `old`: lists the places, links and the rest in every save from before that.
    readSaved: (old = false) => call<{ queued: number }>('POST', '/jobs/read-saved', old ? { query: { old: 1 } } : {}),

    // `source` names the importer, so the server can say what it expected.
    // `files` carries every file of one export at once: an Instagram export is
    // two, and importing them separately lost its collections.
    importFiles: (req: Body<'import'>) => post<ImportResult>('/imports', req),
    backups: () => get<Backups>('/backups'),
    setBackups: (change: Body<'backups'>) => call<Backups>('PATCH', '/backups', { body: change }),
    // The file itself is the body: it is the whole library, which base64 would
    // inflate by a third and the server would have to hold in memory.
    restore: (file: Blob) => post<RestoreResult>('/restore', file),
    wipe: (confirm: string) => post<WipeResult>('/wipe', { confirm } satisfies Body<'wipe'>),

    // For a browser to download by itself. `restore` is for the phone app, which
    // streams a backup there from its disk: its files are not Blobs `restore()` can send.
    links: {
      restore: `${base}/restore`,
      export: `${base}/export`,
      backupNow: `${base}/backups/now`,
      backup: (name: string) => `${base}/backups/${at(name)}`,
    },
  }
}
