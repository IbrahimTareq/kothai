import type { Connected, EndpointInfo, Settings } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import * as ai from '../ai/index.ts'
import * as settings from '../core/db/settings.ts'
import { indexIfNeeded } from '../understand/requests.ts'
import { ROLES } from '../ai/roles.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { _validateModels } from './model-selection.ts'
import { getAiConfig, setAiCredentials } from '../config.ts'
import { writeCredentials, writeRoleCredentials, clearCredentials } from '../data/credentials.ts'
import { findOllama, pickModels, providerOf, refusalOf, tryKey } from '../ai/connect.ts'
import { listModels } from '../ai/providers/remote-endpoint.ts'
import { ENDPOINTS, endpointAt, findEndpoint } from '../ai/endpoints.ts'
import type { Endpoint } from '../ai/endpoints.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Body } from '@kothai/api/requests'
import type { Role } from '../ai/roles.ts'
import type { ModelSelection } from '../ai/providers/types.ts'

// The endpoint routes' own options object. `dir` and `load` are both test
// seams: the credential directory and the provider loader, forwarded
// untouched. `load` is derived from reconfigure's own signature rather than
// re-spelled, so the two cannot drift.
interface RouteOptions {
  dir?: string
  load?: NonNullable<Parameters<typeof ai.reconfigure>[1]>['load']
}

// ---- settings: model selection --------------------------------------------
// Only the endpoint's HOSTNAME is echoed — never the full URL and never the
// key. Some providers carry credentials in the URL path, so the whole string
// is treated as secret.
//
// `inherited` is identity, not equality: resolveAiConfig hands an inheriting
// role the shared entry itself, so a role given its own entry at the same URL
// still reports as its own — the one the user can clear. No URL is no entry
// either: embeddings borrowing a chat-only endpoint, which resolveAiConfig turns off.
//
// `providerId` is a catalogue id, never a credential: it is how Settings knows
// the shared endpoint is Claude, and so not to offer it for embeddings.
function endpointInfo(role: Role = 'llm'): EndpointInfo {
  const { roles } = getAiConfig()
  const { baseUrl, providerId } = roles[role]
  const inherited = role !== 'llm' && (roles[role] === roles.llm || !baseUrl)
  if (!baseUrl) return { configured: false, host: null, inherited, providerId: null }
  try {
    return { configured: true, host: new URL(baseUrl).hostname, inherited, providerId }
  } catch {
    return { configured: true, host: null, inherited, providerId }
  }
}

// With any *_BASE_URL set by env the credential file is ignored, so a save answered 200 and changed nothing.
const envManaged = (res: ServerResponse) =>
  fail(res, 409, 'env_managed', 'The endpoint is set by environment variables on this install.')

export async function handleGetSettings(userId: string, res: ServerResponse): Promise<void> {
  const endpoints = { llm: endpointInfo('llm'), embed: endpointInfo('embed'), vision: endpointInfo('vision') }
  const body: Settings = {
    models: settings.get(userId),
    presets: await ai.listModels(),
    endpoint: endpoints.llm,
    endpoints,
    // 'env' draws the Connection panel read-only: every endpoint route refuses there.
    source: getAiConfig().source,
    // The model names env pins, so Settings shows the one in use, read-only.
    // When this carried only flags, Settings showed the stored name that env
    // overrides. A model name is not a credential.
    envModels: getAiConfig().envModels,
    // Static and credential-free, so the key field needs no second request.
    catalogue: ENDPOINTS,
  }
  json(res, 200, body)
}

// ---- connecting a service --------------------------------------------------
// PUT /settings/ai, in first run and after it: a pasted key, Ollama, or an
// address someone typed. One call finds out whose it is, picks the models, tries
// them once and only then saves, so a refused key never replaces a working one.
export async function handleConnectAi(
  userId: string,
  req: IncomingMessage,
  res: ServerResponse,
  opts: RouteOptions = {},
): Promise<void> {
  if (getAiConfig().source === 'env') return envManaged(res)
  const { role, ...fields } = await readBodyAs(req, bodies.connectAi)
  const target = await locate(fields, role)
  if ('code' in target) return fail(res, 400, target.code, target.error)
  const { entry, baseUrl, apiKey, listed } = target

  // The same service again is a new key: the models chosen since stay.
  const { roles, envModels } = getAiConfig()
  const now = roles[role ?? 'llm']
  const models = pickModels(entry, listed)
  if (now.baseUrl === baseUrl) {
    const stored = settings.get(userId)
    for (const r of ROLES) if (r !== (role ?? 'llm') || stored[r]) models[r] = stored[r]
  }
  const model = envModels[role ?? 'llm'] ?? models[role ?? 'llm']
  if (!model) return fail(res, 400, 'model_missing', nothingFor(role ?? 'llm', entry))
  const refusal = await tryKey({ entry, baseUrl, apiKey, model, role: role ?? 'llm' })
  if (refusal) return fail(res, 400, refusal.code, refusal.error)

  const endpoint = { baseUrl, apiKey, providerId: entry?.id ?? null }
  setAiCredentials(role ? writeRoleCredentials(role, endpoint, opts.dir) : writeCredentials(endpoint, opts.dir))
  // Before reconfiguring, which boots the provider with the stored names. A
  // role's own service names only its model; the shared one only the roles
  // borrowing it. Seeding all three gave embeddings on their own Ollama the new
  // service's model name, and re-embedded the library with a model Ollama lacks.
  const after = getAiConfig().roles
  const own = (r: Role) => r !== 'llm' && after[r] !== after.llm && after[r].baseUrl !== null
  const named = role ? [role] : ROLES.filter(r => !own(r))
  settings.save(userId, { configured: true, models: Object.fromEntries(named.map(r => [r, models[r]])) })
  await ai.reconfigure(settings.get(userId), { load: opts.load })
  // Vectors are named after the model and address that made them, so a move is
  // noticed here whichever of the two changed.
  indexIfNeeded(userId)

  const off = ROLES.filter(r => !ai.roleEnabled(r))
  const body: Connected = {
    provider: entry?.label ?? new URL(baseUrl).hostname,
    pictures: !off.includes('vision'),
    search: !off.includes('embed'),
    // What an Ollama could be given to do the rest.
    missing: entry && !entry.needsKey ? off.map(r => entry.defaults[r]) : [],
  }
  json(res, 200, body)
}

type Target = { entry: Endpoint | null; baseUrl: string; apiKey: string | null; listed: string[] }

async function locate(
  fields: Omit<Body<'connectAi'>, 'role'>,
  role?: 'embed' | 'vision',
): Promise<Target | { code: string; error: string }> {
  const invalid = (error: string) => ({ code: 'invalid_input', error })
  const apiKey = fields.key?.trim() || null
  if (fields.baseUrl) {
    const baseUrl = fields.baseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:$/.test(URL.parse(baseUrl)?.protocol ?? ''))
      return invalid('An address starts with http:// or https://, like http://192.168.1.20:8000/v1.')
    // Typed, but one Kothai knows: it gets that service's models and rules.
    const entry = endpointAt(baseUrl)
    try {
      return { entry, baseUrl, apiKey, listed: await listModels(baseUrl, apiKey) }
    } catch (e) {
      return refusalOf(e, entry, '')
    }
  }
  const entry = fields.providerId ? findEndpoint(fields.providerId) : apiKey ? providerOf(apiKey) : null
  if (!entry && apiKey && !fields.providerId)
    return { code: 'unknown_key', error: 'Kothai does not recognise this key. Which service is it from?' }
  if (!entry || (entry.needsKey && !apiKey)) return invalid('Paste an API key.')
  if (role === 'embed' && !entry.servesEmbeddings)
    return invalid(`${entry.label} cannot do search by meaning. Paste a key from another service for it.`)
  if (entry.needsKey) return { entry, baseUrl: entry.baseUrl, apiKey, listed: [] }
  const found = await findOllama(entry)
  if (!found) return { code: 'unreachable', error: 'Ollama did not answer. Start it, then try again.' }
  return { entry, baseUrl: found.baseUrl, apiKey: null, listed: found.models }
}

const nothingFor = (role: Role, entry: Endpoint | null) =>
  entry
    ? `Ollama has no model for this yet. Run: ollama pull ${entry.defaults[role]}`
    : 'That address lists no model Kothai can use for this.'

// GET /settings/ai/ollama: whether to offer it. Saves nothing.
export async function handleFindOllama(res: ServerResponse): Promise<void> {
  const entry = findEndpoint('ollama-local')
  json(res, 200, { found: entry !== null && (await findOllama(entry)) !== null })
}

// Disconnect: forget the credential, which leaves AI off — there is no
// on-device provider to fall back on any more. With { role }, forget only that
// role's own endpoint; it falls back to the shared one.
//
// The endpoint's model names are deliberately kept. They cost nothing while
// unused, and keeping them means reconnecting the same service later does not
// mean typing three ids again. What does NOT survive is the key.
export async function handleClearEndpoint(
  userId: string,
  req: IncomingMessage,
  res: ServerResponse,
  opts: RouteOptions = {},
): Promise<void> {
  if (getAiConfig().source === 'env') return envManaged(res)
  const { role } = await readBodyAs(req, bodies.disconnectAi)
  if (role) {
    setAiCredentials(writeRoleCredentials(role, null, opts.dir))
    // Back on the shared provider's model: the override's stayed stored and was
    // sent where it was unknown. A URL outside the catalogue has no default.
    const fallback = findEndpoint(getAiConfig().roles.llm.providerId)?.defaults[role]
    if (fallback) settings.save(userId, { models: { [role]: fallback } })
  } else {
    clearCredentials(opts.dir)
    setAiCredentials(null)
  }
  await ai.reconfigure(settings.get(userId), { load: opts.load })
  indexIfNeeded(userId)
  json(res, 200, { ok: true, endpoint: endpointInfo() })
}

// Model names, and the end of first run for someone who connects nothing.
export async function handleSaveSettings(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const fields = await readBodyAs(req, bodies.settings)
  const models = _validateModels(fields.models)
  if (models.error) return fail(res, 400, 'invalid_input', models.error)
  if (!fields.configured && !Object.keys(models.remote).length)
    return fail(res, 400, 'nothing_to_update', 'nothing to change')

  const patch = fields.configured ? { ...(await modelsForEnv(userId)), ...models.remote } : models.remote
  settings.save(userId, { models: patch, configured: fields.configured })
  // Role-keyed { llm, embed, vision }, the shape the provider takes.
  await ai.applySettings(settings.get(userId))
  // A new embedding model needs the library indexed with it: left on the old
  // model's vectors, search would compare two that have nothing in common.
  indexIfNeeded(userId)
  json(res, 200, { ok: true, models: settings.get(userId), warnings: models.warnings })
}

// An endpoint set by environment, for the roles nothing has named a model for.
// First run used to ask; without this they would stay off.
async function modelsForEnv(userId: string): Promise<ModelSelection> {
  const { source, roles, envModels } = getAiConfig()
  if (source !== 'env') return {}
  const stored = settings.get(userId)
  const picked: ModelSelection = {}
  for (const role of ROLES) {
    const { baseUrl, apiKey } = roles[role]
    if (!baseUrl || envModels[role] || stored[role]) continue
    picked[role] = pickModels(endpointAt(baseUrl), await listModels(baseUrl, apiKey).catch(() => []))[role]
  }
  return picked
}
