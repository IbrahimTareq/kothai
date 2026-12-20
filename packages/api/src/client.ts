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
  Duplicates,
  ImportResult,
  Info,
  ItemDetail,
  ItemsPage,
  ItemsQuery,
  Key,
  Jobs,
  NewKey,
  RestoreResult,
  Settings,
  Space,
  Status,
  TelegramState,
  Usage,
  WipeResult,
} from './types.ts'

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
type OneSpace = { space: Space }
const at = encodeURIComponent

interface CallOptions {
  query?: Record<string, string | number | undefined>
  body?: unknown // a Blob goes as it is, anything else as JSON
  accept?: string
  signal?: AbortSignal
  keepalive?: boolean
}

// Only global fetch, URL and URLSearchParams: this runs in the browser and in
// React Native, where node: imports crash at bundle time. `fetch` is injectable
// because Expo's global fetch cannot stream; the app passes `expo/fetch`.
export function createClient(opts: { baseUrl: string; token?: string; fetch?: typeof globalThis.fetch }) {
  const base = `${opts.baseUrl.replace(/\/+$/, '')}/api/v1`

  async function send(method: string, path: string, o: CallOptions): Promise<Response> {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) qs.set(k, String(v))
    const headers: Record<string, string> = {}
    if (opts.token) headers.authorization = `Bearer ${opts.token}`
    if (o.accept) headers.accept = o.accept
    const file = typeof Blob !== 'undefined' && o.body instanceof Blob
    // On every change, body or not. Neither type is CORS-safelisted, so a browser
    // asks first before sending one from another site, and the server refuses a
    // change without one (apps/server/routes/auth.ts): that closes the hole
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
    item: (id: string) => get<OneItem>(`/items/${at(id)}`),
    // Not idempotent: sent again after a timeout, it saves a second item.
    saveItem: (req: Body<'saveItem'>) => post<OneItem>('/items', req),
    updateItem: (id: string, patch: Body<'updateItem'>) => call<OneItem>('PATCH', `/items/${at(id)}`, { body: patch }),
    // keepalive: a delete held for Undo is sent as the page closes.
    deleteItem: (id: string) => call<{ ok: true }>('DELETE', `/items/${at(id)}`, { keepalive: true }),
    // Labels it again, discarding its current tags.
    relabelItem: (id: string) => post<OneItem>(`/items/${at(id)}/relabel`),
    // Fetches an Instagram post's slides, once. Answers with the item either
    // way: without slides if it was a single picture.
    loadSlides: (id: string) => post<OneItem>(`/items/${at(id)}/slides`),
    duplicates: () => get<Duplicates>('/items/duplicates'),
    changes: (since?: string) => get<Changes>('/changes', { since }),

    spaces: () => get<{ spaces: Space[] }>('/spaces'),
    createSpace: (req: Body<'createSpace'>) => post<OneSpace>('/spaces', req),
    updateSpace: (id: string, patch: Body<'updateSpace'>) =>
      call<OneSpace>('PATCH', `/spaces/${at(id)}`, { body: patch }),
    deleteSpace: (id: string) => del<{ ok: true }>(`/spaces/${at(id)}`),
    addToSpace: (id: string, itemId: string) => call<OneSpace>('PUT', `/spaces/${at(id)}/items/${at(itemId)}`),
    removeFromSpace: (id: string, itemId: string) => del<OneSpace>(`/spaces/${at(id)}/items/${at(itemId)}`),

    // The answer arrives through `on` as it is written. A server that answers in
    // one piece (an empty library, a question about a picture) is heard the same
    // way. Aborting `signal` stops the model.
    ask: async (req: Body<'ask'>, on: AskListener, signal?: AbortSignal): Promise<{ chatId: string }> => {
      const res = await send('POST', '/ask', { body: req, accept: 'text/event-stream', signal })
      if (!res.ok || !res.body || !/text\/event-stream/.test(res.headers.get('content-type') ?? '')) {
        const whole = await read<Answer>(res)
        on.onSources?.(whole.sources)
        on.onDelta?.(whole.answer)
        return { chatId: whole.chatId }
      }
      const { chatId, failure } = await readAnswer(res.body, on)
      if (failure) throw new ApiRequestError(res.status, failure.code ?? 'network', failure.error ?? 'Ask failed')
      return { chatId }
    },
    chats: (o: { cursor?: string; limit?: number } = {}) => get<ChatsPage>('/chats', o),
    chat: (id: string) => get<{ chat: Chat }>(`/chats/${at(id)}`),
    renameChat: (id: string, title: string) =>
      call<{ chat: Pick<ChatSummary, 'id' | 'title' | 'updatedAt'> }>('PATCH', `/chats/${at(id)}`, {
        body: { title } satisfies Body<'renameChat'>,
      }),
    deleteChat: (id: string) => del<{ ok: true }>(`/chats/${at(id)}`),

    status: () => get<Status>('/status'),
    settings: () => get<Settings>('/settings'),
    saveSettings: (patch: Body<'settings'>) => call<{ ok: true }>('PATCH', '/settings', { body: patch }),
    // Ends first run: the models to use, or { skip: true } to go without AI.
    setup: (req: Body<'setup'>) => post<{ ok: true }>('/setup', req),
    // `models` are the service's suggested ids, sent with it so that its roles
    // come up named. With `role`, the service is that role's own and the shared
    // one is untouched.
    connectAi: (req: Body<'connectAi'>) => call<{ ok: true }>('PUT', '/settings/ai', { body: req }),
    // Forgets the key, which leaves AI off. The model names are kept, so
    // reconnecting the same service is one paste. With `role`, only that role's
    // own service goes, and it is back on the shared one.
    disconnectAi: (req: Body<'disconnectAi'> = {}) => del<{ ok: true }>('/settings/ai', req),
    // A refused key is an answer, not an error. `baseUrl` is the address that
    // answered, the one to save: the Ollama entry has two.
    testAi: (req: Body<'testAi'>) => post<{ ok: boolean; error?: string; baseUrl?: string }>('/settings/ai/test', req),
    telegram: () => get<TelegramState>('/settings/telegram'),
    connectTelegram: (botToken: string) =>
      call<TelegramState>('PUT', '/settings/telegram', { body: { botToken } satisfies Body<'telegram'> }),
    disconnectTelegram: () => del<TelegramState>('/settings/telegram'),
    // A browser keeps the session as a cookie; a script should use a key instead.
    signIn: (req: Body<'signIn'>) => post<{ ok: true }>('/sessions', req),
    signOut: () => del<{ ok: true }>('/sessions/current'),
    keys: () => get<Key[]>('/keys'),
    // Only this answer carries the key itself.
    createKey: (req: Body<'createKey'>) => post<NewKey>('/keys', req),
    removeKey: (id: string) => del<{ ok: true }>(`/keys/${at(id)}`),
    usage: () => get<Usage>('/usage'),

    jobs: () => get<Jobs>('/jobs'),
    retryJobs: () => post<{ retried: number }>('/jobs/retry'),
    // These items are on screen: fetch them first.
    prioritizeJobs: (ids: string[]) =>
      post<{ promoted: number }>('/jobs/prioritize', { ids } satisfies Body<'prioritize'>),
    // Labels the whole library again. Unlike readSaved, it redoes work that
    // already succeeded.
    relabelAll: () => post<{ queued: number }>('/jobs/relabel-all'),
    readSaved: () => post<{ queued: number }>('/jobs/read-saved'),

    // `source` names the importer, so the server can say what it expected.
    // `files` carries every file of one export at once: an Instagram export is
    // two, and importing them separately lost its collections.
    importFiles: (req: Body<'import'>) => post<ImportResult>('/imports', req),
    backups: () => get<Backups>('/backups'),
    setBackups: (enabled: boolean) =>
      call<Backups>('PATCH', '/backups', { body: { enabled } satisfies Body<'backups'> }),
    // The file itself is the body: it is the whole library, which base64 would
    // inflate by a third and the server would have to hold in memory.
    restore: (file: Blob) => post<RestoreResult>('/restore', file),
    wipe: (confirm: string) => post<WipeResult>('/wipe', { confirm } satisfies Body<'wipe'>),

    // For a browser to download by itself.
    links: {
      export: `${base}/export`,
      backupNow: `${base}/backups/now`,
      backup: (name: string) => `${base}/backups/${at(name)}`,
    },
  }
}
