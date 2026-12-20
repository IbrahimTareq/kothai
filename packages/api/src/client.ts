import type { Body } from './requests.ts'
import type {
  ApiError,
  Backups,
  CaptureTokenState,
  Changes,
  ImportResult,
  Info,
  Jobs,
  NotesPage,
  RestoreResult,
  SaveRequest,
  SaveResponse,
  Settings,
  SpacesList,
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

interface CallOptions {
  query?: Record<string, string | number | undefined>
  body?: unknown // a Blob goes as it is, anything else as JSON
}

// Only global fetch, URL and URLSearchParams: this runs in the browser and in
// React Native, where node: imports crash at bundle time. `fetch` is injectable
// because Expo's global fetch cannot stream; the app passes `expo/fetch`.
export function createClient(opts: { baseUrl: string; token?: string; fetch?: typeof globalThis.fetch }) {
  const base = `${opts.baseUrl.replace(/\/+$/, '')}/api/v1`

  async function call<T>(method: string, path: string, { query = {}, body }: CallOptions = {}): Promise<T> {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) if (v !== undefined) qs.set(k, String(v))
    const headers: Record<string, string> = {}
    if (opts.token) headers.authorization = `Bearer ${opts.token}`
    const file = typeof Blob !== 'undefined' && body instanceof Blob
    // On every change, body or not. Neither type is CORS-safelisted, so a browser
    // asks first before sending one from another site, and the server refuses a
    // change without one (apps/server/routes/auth.ts): that closes the hole
    // SameSite=Lax leaves open between ports on localhost.
    if (method !== 'GET') headers['content-type'] = file ? 'application/octet-stream' : 'application/json'
    // toString(), not qs.size: older React Native URLSearchParams polyfills lack
    // size, and `undefined` would silently drop every query string.
    const q = qs.toString()
    let res: Response
    try {
      res = await (opts.fetch ?? fetch)(`${base}${path}${q ? `?${q}` : ''}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: file ? body : JSON.stringify(body) }),
      })
    } catch (e) {
      throw new ApiRequestError(0, 'network', e instanceof Error ? e.message : 'network error')
    }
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
  const get = <T>(path: string, query?: CallOptions['query']) => call<T>('GET', path, { query })
  const post = <T>(path: string, body?: unknown) => call<T>('POST', path, { body })
  const del = <T>(path: string, body?: unknown) => call<T>('DELETE', path, { body })

  return {
    info: () => get<Info>('/info'),
    notes: (o: { cursor?: string; limit?: number; space?: string } = {}) => get<NotesPage>('/notes', o),
    spaces: () => get<SpacesList>('/spaces'),
    changes: (since?: string) => get<Changes>('/changes', { since }),
    save: (req: SaveRequest) => post<SaveResponse>('/save', req),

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
    // Only the answer to create carries the token itself.
    captureToken: () => get<CaptureTokenState>('/capture-token'),
    createCaptureToken: () => post<CaptureTokenState>('/capture-token'),
    revokeCaptureToken: () => del<CaptureTokenState>('/capture-token'),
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
      backup: (name: string) => `${base}/backups/${encodeURIComponent(name)}`,
    },
  }
}
