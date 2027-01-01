// The AI services as Settings shows them: which is connected, what each role
// uses, and whether it works. Apart from types.ts, which had reached its limit.

export interface RoleStatus {
  state: 'off' | 'idle' | 'loading' | 'ready' | 'error'
  progress: number
  message: string
  model: string
}

export interface Status {
  // Who is asking. Someone the owner invited shares the library, and is refused
  // `owner_only` for its settings, its backups and erasing it.
  account: { email: string; owner: boolean }
  roles: { llm: RoleStatus; embed: RoleStatus; vision: RoleStatus; speech: RoleStatus }
  aggregate: { state: 'loading' | 'ready' | 'error'; progress: number; message: string }
  configured: boolean // false until first run has connected a service or skipped
  count: number
  // upgradeNeeded: a library from when AI ran on the device, first run done, no
  // role with an endpoint. keywordOnly: Ask finds by words, not by meaning.
  ai: { upgradeNeeded: boolean; keywordOnly: boolean }
  // Why the last daily backup failed, until one succeeds.
  backupFailure: { at: string; error: string } | null
  // Where other devices on the same network open this Kothai, when the installer
  // could tell. The web app needs it only when opened at localhost.
  networkAddress: string | null
}

// One entry of an endpoint's model catalogue.
export interface ModelOption {
  key: string
  label: string
}

export interface EndpointInfo {
  configured: boolean
  host: string | null
  // A role other than llm with no endpoint of its own, borrowing the shared one.
  inherited: boolean
  // The catalogue entry it is, or null for a URL that is none (env, typed).
  providerId: string | null
}

// One entry in the server's catalogue of known endpoints (apps/server/ai/endpoints.ts).
export interface EndpointOption {
  id: string
  label: string
  needsKey: boolean
  servesEmbeddings: boolean
  servesSpeech: boolean
  keyPrefixes: string[] // see keys.ts
  note: string
  keyUrl?: string
}

// What works now that a service is connected. Reading and labelling always does.
export interface Connected {
  provider: string
  pictures: boolean
  search: boolean // by meaning
  missing: string[] // models an Ollama could be given to do the rest
}

export interface Settings {
  models: { llm: string; embed: string; vision: string; speech: string }
  // The endpoint's model catalogue per role.
  presets: { llm: ModelOption[]; embed: ModelOption[]; vision: ModelOption[]; speech: ModelOption[] }
  endpoint: EndpointInfo
  // Per role; `endpoint` is the llm entry, which is also the shared one.
  endpoints: { llm: EndpointInfo; embed: EndpointInfo; vision: EndpointInfo; speech: EndpointInfo }
  // The model names env vars set. Shown read-only: a saved name would never be used.
  envModels: Partial<Record<'llm' | 'embed' | 'vision' | 'speech', string>>
  // 'env' when KOTHAI_AI_*_BASE_URL is set: the endpoint routes all refuse then.
  source: 'env' | 'file' | 'none'
  // The known services: where to get a key, and whose one is.
  catalogue: EndpointOption[]
}
