import { endpointAt, findEndpoint } from './endpoints.ts'
import type { Endpoint } from './endpoints.ts'
import { ROLES, type Role } from './roles.ts'

// ---- inference endpoint resolution ----------------------------------------
// Precedence is env -> credential file -> nothing, and env wins as a PAIR: if
// KOTHAI_AI_BASE_URL is set, the key must come from the environment too. Mixing
// a stored key into an operator-supplied URL would send a credential somewhere
// its owner never pointed it. The same holds per role (a role's env URL takes
// only its own env key, never the shared one), and it holds for the file as a
// whole: if ANY *_BASE_URL env var is set the credential file is ignored, since
// a stored role key could otherwise be paired with a URL the operator set.
//
// Every field is nullable on the way in: the file may hold a URL with no key
// (a local Ollama needs none), and readCredentials() itself returns null when
// there is no file at all.
export interface RoleEndpoint {
  baseUrl: string | null
  apiKey: string | null
  providerId: string | null
}

export interface AiCredentials extends Partial<RoleEndpoint> {
  roles?: Partial<Record<Exclude<Role, 'llm'>, RoleEndpoint>>
}

export interface AiConfig {
  roles: Record<Role, RoleEndpoint>
  envModels: Partial<Record<Role, string>>
  source: 'env' | 'file' | 'none'
}

// Borrowing an endpoint that lacks the route is no endpoint at all for that
// role: with Claude, embeddings and every re-embed went to its URL and failed on
// every note. Decided here, so boot, roleEnabled and the settings route's
// re-embed check cannot disagree. An address Kothai does not know is trusted.
const lends = (known: Endpoint | null, role: Exclude<Role, 'llm'>): boolean =>
  !known || (role === 'embed' ? known.servesEmbeddings : role === 'speech' ? known.servesSpeech : true)

const NO_ENDPOINT: RoleEndpoint = { baseUrl: null, apiKey: null, providerId: null }

export function resolveAiConfig(env: NodeJS.ProcessEnv = process.env, creds: AiCredentials | null = null): AiConfig {
  const strip = (u: string): string => u.replace(/\/+$/, '')
  const envModels: Partial<Record<Role, string>> = {}
  if (env.KOTHAI_AI_LLM_MODEL) envModels.llm = env.KOTHAI_AI_LLM_MODEL
  if (env.KOTHAI_AI_VISION_MODEL) envModels.vision = env.KOTHAI_AI_VISION_MODEL
  if (env.KOTHAI_AI_EMBED_MODEL) envModels.embed = env.KOTHAI_AI_EMBED_MODEL
  if (env.KOTHAI_AI_SPEECH_MODEL) envModels.speech = env.KOTHAI_AI_SPEECH_MODEL

  const envMode = !!(
    env.KOTHAI_AI_BASE_URL ||
    env.KOTHAI_AI_VISION_BASE_URL ||
    env.KOTHAI_AI_EMBED_BASE_URL ||
    env.KOTHAI_AI_SPEECH_BASE_URL
  )
  let roles: Record<Role, RoleEndpoint>
  let source: AiConfig['source']
  if (envMode) {
    // providerId only ever comes from the file: an operator setting an endpoint
    // by environment variable is naming a URL, not picking a catalogue entry.
    const pair = (url: string | undefined, key: string | undefined): RoleEndpoint =>
      url ? { baseUrl: strip(url), apiKey: key || null, providerId: null } : NO_ENDPOINT
    const llm = pair(env.KOTHAI_AI_BASE_URL, env.KOTHAI_AI_API_KEY)
    // Matched on the URL, since env names no entry:
    // KOTHAI_AI_BASE_URL=https://api.anthropic.com/v1 gave embeddings Claude's
    // URL, every embed 404'd, and each boot's sweep stopped at the first note.
    const known = endpointAt(llm.baseUrl)
    const own = (role: Exclude<Role, 'llm'>, url: string | undefined, key: string | undefined) =>
      url ? pair(url, key) : lends(known, role) ? llm : NO_ENDPOINT
    roles = {
      llm,
      vision: own('vision', env.KOTHAI_AI_VISION_BASE_URL, env.KOTHAI_AI_VISION_API_KEY),
      embed: own('embed', env.KOTHAI_AI_EMBED_BASE_URL, env.KOTHAI_AI_EMBED_API_KEY),
      speech: own('speech', env.KOTHAI_AI_SPEECH_BASE_URL, env.KOTHAI_AI_SPEECH_API_KEY),
    }
    source = 'env'
  } else {
    const entry = (e: Partial<RoleEndpoint> | undefined): RoleEndpoint =>
      e?.baseUrl
        ? { baseUrl: strip(e.baseUrl), apiKey: e.apiKey || null, providerId: e.providerId || null }
        : NO_ENDPOINT
    const shared = entry(creds ?? undefined)
    const known = findEndpoint(shared.providerId)
    const roleEntry = (role: Exclude<Role, 'llm'>): RoleEndpoint => {
      const own = entry(creds?.roles?.[role])
      if (own.baseUrl) return own
      return lends(known, role) ? shared : NO_ENDPOINT
    }
    roles = { llm: shared, vision: roleEntry('vision'), embed: roleEntry('embed'), speech: roleEntry('speech') }
    const any = ROLES.some(r => roles[r].baseUrl)
    source = any ? 'file' : 'none'
  }
  return { roles, envModels, source }
}
