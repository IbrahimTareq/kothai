// What /api/v1 answers. Server and clients both import these as types only, so a drift between them is a typecheck error rather than a field that
// silently reads undefined on a phone.

export const API_VERSION = 1

export interface ApiError {
  error: string
  code: string
}

export interface Info {
  apiVersion: number
  minClientVersion: number
  signIn: ('password' | 'none')[]
  cloud: boolean
}

// What card() in apps/server/routes/notes.ts sends: ServerNote (apps/server/types.ts)
// minus `embedding`, which never leaves the server, and the sweep bookkeeping
// card() strips. Every field the server may omit is optional.
export interface Note {
  id: string
  createdAt: string
  type: 'link' | 'video'
  category: string
  title: string
  summary: string
  tags: string[]
  content: string
  url: string | null
  account?: string | null
  mindNote?: string
  pending?: boolean
  metaFetched?: boolean
  siteTitle?: string | null
  siteDesc?: string | null
  siteName?: string | null
  thumb?: string | null
  thumbRatio?: number | null
  slides?: string[]
  score?: number
}

export interface Space {
  id: string
  name: string
  parentId?: string
  count: number
  createdAt: string
}

export interface NotesPage {
  notes: Note[]
  next: string | null
}

export interface SpacesList {
  spaces: Space[]
}

export type Changes =
  | { resync: true; cursor: string }
  | { resync?: false; cursor: string; notes: Note[]; deleted: string[]; spaces?: Space[] }

export interface SaveRequest {
  url: string
  note?: string
}

export interface SaveResponse {
  note: Note
}

// ---- settings and work -------------------------------------------------------

export interface RoleStatus {
  state: 'off' | 'idle' | 'loading' | 'ready' | 'error'
  progress: number
  message: string
  model: string
}

export interface Status {
  roles: { llm: RoleStatus; embed: RoleStatus; vision: RoleStatus }
  aggregate: { state: 'loading' | 'ready' | 'error'; progress: number; message: string }
  configured: boolean // false until the first-run model picker is completed
  count: number
  // upgradeNeeded: a library from when AI ran on the device, first run done, no
  // role with an endpoint. keywordOnly: Ask finds by words, not by meaning.
  ai: { upgradeNeeded: boolean; keywordOnly: boolean }
}

// One entry of an endpoint's model catalogue.
export interface ModelOption {
  key: string
  label: string
}

export interface EndpointInfo {
  configured: boolean
  host: string | null
  // A vision or embed role with no endpoint of its own, borrowing the shared one.
  inherited: boolean
  // The catalogue entry it is, or null for a URL that is none (env, typed).
  providerId: string | null
}

// One entry in the server's catalogue of known endpoints (apps/server/ai/endpoints.ts).
// `defaults` are seeds for the model fields, not a promise that those ids exist.
export interface EndpointOption {
  id: string
  label: string
  baseUrl: string
  needsKey: boolean
  servesEmbeddings: boolean
  note: string
  keyUrl?: string
  defaults: { llm: string; embed: string; vision: string }
}

export interface Settings {
  models: { llm: string; embed: string; vision: string }
  // The endpoint's model catalogue per role.
  presets: { llm: ModelOption[]; embed: ModelOption[]; vision: ModelOption[] }
  endpoint: EndpointInfo
  // Per role; `endpoint` is the llm entry, which is also the shared one.
  endpoints: { llm: EndpointInfo; embed: EndpointInfo; vision: EndpointInfo }
  // The model names env vars set. Shown read-only: a saved name would never be used.
  envModels: Partial<Record<'llm' | 'embed' | 'vision', string>>
  // 'env' when KOTHAI_AI_*_BASE_URL is set: the endpoint routes all refuse then.
  source: 'env' | 'file' | 'none'
  // The known services the wizard and Settings offer as tiles.
  catalogue: EndpointOption[]
  // Which provider the installer already asked about — an id from `catalogue`,
  // or null when the install did not go through the installer.
  setup: { providerId: string | null }
}

// Every /settings/telegram route answers with this, never the bot token itself
// (see apps/server/routes/telegram.ts).
export interface TelegramState {
  connected: boolean
  botUsername: string | null
  boundChatId: number | null
  pairingCode: string | null
}

export interface CaptureTokenState {
  exists: boolean
  /** Whether KOTHAI_PASSWORD is set — without it /api/save needs no token. */
  gated: boolean
  /** Present only in the response that created it; never sent again. */
  token?: string
}

// Items sharing a link, oldest first within each group
// (apps/server/routes/duplicates.ts).
export interface DuplicateItem {
  id: string
  title: string
  url: string
  createdAt: string
}

export interface Duplicates {
  groups: DuplicateItem[][]
}

// Background work left and failed, and what was saved
// before that no AI model has read (`count`), with what reading it would take.
// An estimate is null until the model has run here.
export interface Jobs {
  count: number
  waiting: number
  running: number
  failed: number
  estimate: { costUsd: number | null; minutes: number | null }
}

// Where AI time and money went. A null count means the endpoint did not report
// it, which is not the same as zero.
export interface UsageGroup {
  key: string
  calls: number
  failed: number
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  costUsd: number | null
  costUnknownCalls: number
  ms: number
}
export interface Usage {
  days: number
  totals: UsageGroup
  byStep: UsageGroup[]
  byTrigger: UsageGroup[]
}

// What apps/server/backups.ts keeps in data/backups.
export interface Backups {
  enabled: boolean
  files: { name: string; kind: 'daily' | 'before-restore'; at: string; size: number }[]
  failure: { at: string; error: string } | null
}

export interface ImportResult {
  importer: string
  imported: number
  skipped: number
  failed: number
  spaces: number
  warnings: string[]
}

export interface RestoreResult {
  restored: { items: number; spaces: number; chats: number }
  savedAs: string
}

export interface WipeResult {
  cleared: { items: number; spaces: number; chats: number; tags: number }
}
