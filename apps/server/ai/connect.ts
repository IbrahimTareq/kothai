// Pasting an AI key: whose it is, whether it works, and which models to use
// with it. First run and Settings both go through here.
import { suits } from '@kothai/api/models'
import { getAiConfig } from '../config.ts'
import { ENDPOINTS, endpointAt } from './endpoints.ts'
import type { Endpoint } from './endpoints.ts'
import { listModels } from './providers/remote-endpoint.ts'
import { postForm, postJson, RemoteError, TIMEOUTS } from './providers/remote-http.ts'
import { heard, speechForm } from './providers/remote-speech.ts'
import type { ModelSelection } from './providers/types.ts'
import { ROLES } from './roles.ts'
import type { Role } from './roles.ts'

// Null for a key that could be from more than one service. The person is asked
// then; the key is never tried around to see who takes it, which would hand it
// to companies it does not belong to.
export function providerOf(key: string): Endpoint | null {
  const k = key.trim()
  return ENDPOINTS.find(e => e.keyPrefixes.some(p => k.startsWith(p))) ?? null
}

// A hosted service's models are the built-in ones: its list runs to hundreds.
// An Ollama, or an address someone typed, has only what is there, so a role
// nothing there suits is left off rather than pointed at a model it lacks.
export function pickModels(entry: Endpoint | null, listed: string[]): Record<Role, string> {
  if (entry?.needsKey) return { ...entry.defaults }
  const pick = (role: Role) => {
    const usual = entry?.defaults[role]
    // Ollama lists a model pulled without a tag as `name:latest`.
    return listed.find(id => usual && (id === usual || id === `${usual}:latest`)) ?? listed.find(id => suits(role, id))
  }
  return {
    llm: pick('llm') ?? '',
    embed: pick('embed') ?? '',
    vision: pick('vision') ?? '',
    speech: pick('speech') ?? '',
  }
}

// Models for an endpoint set by environment, when nothing at all has been named:
// the installer's --endpoint gives an address and no more. Asked as first run
// ends, and at each start in case it was down then. A blank beside a name is a
// role someone switched off, so it stays off.
export async function modelsForEnv(stored: Record<Role, string>): Promise<ModelSelection> {
  const { source, roles, envModels } = getAiConfig()
  if (source !== 'env' || ROLES.some(r => stored[r])) return {}
  const picked: ModelSelection = {}
  for (const role of ROLES) {
    const { baseUrl, apiKey } = roles[role]
    if (!baseUrl || envModels[role]) continue
    picked[role] = pickModels(endpointAt(baseUrl), await listModels(baseUrl, apiKey).catch(() => []))[role]
  }
  return picked
}

export async function findOllama(entry: Endpoint): Promise<{ baseUrl: string; models: string[] } | null> {
  for (const baseUrl of [entry.baseUrl, entry.fallbackUrl]) {
    if (!baseUrl) continue
    try {
      return { baseUrl, models: await listModels(baseUrl, null) }
    } catch {
      // Not at this address.
    }
  }
  return null
}

export interface Refusal {
  code: 'key_refused' | 'no_credit' | 'model_missing' | 'unreachable'
  error: string
}

// The same words from three companies for an account that cannot pay. Google
// also says "quota" when its free allowance is used up for now.
const NO_CREDIT = /insufficient_quota|exceeded your current quota|credit balance|insufficient credits/i

// One small real call, with the model that will be used. Listing the models
// proves too little: it works on an account with no credit, and OpenRouter
// answers it to a made-up key. Null when it worked. No retries: someone is
// watching. (A model that refuses the reasoning field is asked again without
// it, in postJson; those refusals are not billed.)
export async function tryKey(t: {
  entry: Endpoint | null
  baseUrl: string
  apiKey: string | null
  model: string
  role: Role
}): Promise<Refusal | null> {
  const [path, body, field] =
    t.role === 'embed'
      ? ['/embeddings', { model: t.model, input: 'ok' }, 'data']
      : [
          '/chat/completions',
          { model: t.model, messages: [{ role: 'user', content: 'Reply with: ok' }], reasoning_effort: 'none' },
          'choices',
        ]
  const notAi = {
    code: 'unreachable' as const,
    error: `${nameOf(t.entry)} answered, but not the way an AI service does.`,
  }
  try {
    if (t.role === 'speech') {
      const form = speechForm(silence(), 'silence.wav', t.model)
      const opts = { apiKey: t.apiKey, timeoutMs: TIMEOUTS.speech, retries: 0 }
      return heard(await postForm(t.baseUrl, '/audio/transcriptions', form, opts)) === null ? notAi : null
    }
    // As long as a real read gets: an Ollama loads the model on its first call.
    const res = await postJson(t.baseUrl, path, body, { apiKey: t.apiKey, timeoutMs: TIMEOUTS.classify, retries: 0 })
    if (typeof res === 'object' && res !== null && Array.isArray((res as Record<string, unknown>)[field])) return null
    return notAi
  } catch (e) {
    return refusalOf(e, t)
  }
}

// A second of nothing, as a WAV: a speech model can be tried only on sound.
function silence(): Blob {
  const bytes = 16_000 * 2 // 16 kHz, 16 bits, one channel
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + bytes, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16) // the length of the format that follows
  wav.writeUInt16LE(1, 20) // plain samples
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16_000, 24)
  wav.writeUInt32LE(bytes, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(bytes, 40)
  return new Blob([wav], { type: 'audio/wav' })
}

const nameOf = (entry: Endpoint | null) => entry?.label ?? 'That address'

const BAD_KEY = /api key not valid|invalid api key|incorrect api key/i

// Written for the person at the key field. The messages in remote-http.ts are
// for whoever set the container's environment, and name variables to check.
export function refusalOf(
  e: unknown,
  { entry, apiKey, model }: { entry: Endpoint | null; apiKey: string | null; model: string },
): Refusal {
  if (!(e instanceof RemoteError)) throw e
  const name = nameOf(entry)
  if (e.status === 402 || NO_CREDIT.test(e.message))
    return {
      code: 'no_credit',
      error: `The key is right, but ${name} says the account is out of credit or over its limit. Sort that out there, then try again.`,
    }
  // Google answers a bad key with a 400.
  if (e.code === 'auth_failed' || BAD_KEY.test(e.message))
    return {
      code: 'key_refused',
      error: `${name} refused that key. Check it was copied whole.${entry?.id === 'gemini' ? ' A key you have just made can take a minute to start working.' : ''}`,
    }
  if (e.code === 'model_not_found')
    return model
      ? { code: 'model_missing', error: `${name} has no model called ${model} for this key.` }
      : { code: 'unreachable', error: 'There is no AI service at that address. Most of them end in /v1.' }
  if (e.code === 'rate_limited')
    return { code: 'unreachable', error: `${name} is busy or limiting requests. Try again in a minute.` }
  if (!e.status)
    return {
      code: 'unreachable',
      error: `${name} did not answer. Check that it is running and can be reached from Kothai.`,
    }
  // It answered and said why, which is the only clue there is. In case it
  // repeated the key, that is taken out.
  const why = /"(?:message|error)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(e.message)?.[1]
  const said = apiKey ? why?.replaceAll(apiKey, '…') : why
  return {
    code: e.code === 'bad_request' ? 'model_missing' : 'unreachable',
    error: said ? `${name} said: ${said}` : `${name} answered with an error (${e.status}). Try again in a minute.`,
  }
}
