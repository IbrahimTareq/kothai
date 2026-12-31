// The AI services Kothai knows — pure data. This is what lets someone paste a key
// instead of typing a base URL and three model ids: `keyPrefixes` says whose key
// it is, and `defaults` which models to use with it (ai/connect.ts).
//
// `servesEmbeddings` is the one field with teeth. Some hosted endpoints expose
// no /embeddings route at all, and semantic search needs one — so an embedding
// role borrowing such an endpoint resolves to no endpoint at all (see
// ai/endpoint-config.ts), and first run offers a second key for search by meaning.
// Claude is the one such entry. Other chat-only services still work as a custom
// address in Settings or by KOTHAI_AI_BASE_URL.
//
// It is a claim about somebody else's product, so check it rather than assume,
// and check the RIGHT list: a provider's chat-model catalogue says nothing
// about whether it serves embeddings. OpenRouter was wrong here for exactly
// that reason — its embedding models are absent from /v1/models and sit behind
// /v1/embeddings/models instead.
//
//   openrouter    curl -s https://openrouter.ai/api/v1/embeddings/models
//   ollama cloud  curl -s https://ollama.com/api/tags      (chat only, checked
//                 2026-09-16; ollama.com/search?c=cloud&c=embedding is empty —
//                 its embedding models are pull-and-run-yourself, not hosted)
//   groq          needs a key even to list models; unverified here.

import type { Role } from './roles.ts'

export interface Endpoint {
  id: string
  label: string
  baseUrl: string
  // Tried by the connection check when baseUrl does not answer; whichever
  // answers is the URL saved. Only the Ollama entry has one — see there.
  fallbackUrl?: string
  needsKey: boolean
  servesEmbeddings: boolean
  // Whether it has /audio/transcriptions. A speech role borrowing one that does
  // not is no endpoint, as with embeddings. Dollars a minute, for the default
  // model alone: OpenAI reports no cost, and an episode's is said before it is
  // spent. Checked 2026-12-25: OpenAI's model page, and OpenRouter's
  // /audio/transcriptions/models.
  servesSpeech: boolean
  speechPerMinute?: number
  // How its keys start. Only prefixes that belong to nobody else: a plain `sk-`
  // is OpenAI's old form and DeepSeek's too, so it is left out and the person asked.
  keyPrefixes: string[]
  note: string
  // Where the key is made. The key field is where first run stalls for
  // anyone who has not got one yet, so it lists where to go.
  keyUrl?: string
  // Only the endpoints whose embedding catalogue lives off /v1/models carry
  // this — see the OpenRouter entry below.
  embeddingsPath?: string
  defaults: Record<Role, string>
}

// There was an 'ollama-railway' entry, for an Ollama deployed beside Kothai by
// a Railway template. Retired: Railway has no GPUs, and on its shared CPU
// llama3.2:3b took 41-84s to classify one note against a 60s budget, with
// captioning off entirely. Railway installs use a hosted endpoint; Ollama
// belongs on the user's own hardware. An install that chose it keeps working —
// the base URL lives in its credential file, not here.
export const ENDPOINTS: Endpoint[] = [
  {
    id: 'ollama-local',
    label: 'Ollama on this machine',
    // Two places an Ollama can be, tried in this order by findOllama
    // (ai/connect.ts) and saved as whichever answers, so nobody types a
    // URL: the compose profile's `ollama` service, then an Ollama on the host.
    // With the host's alone, Kothai never reached the profile's
    // Ollama, which publishes no port. host.docker.internal is the host from
    // inside the container on Docker Desktop, and on Linux because the
    // installer passes --add-host and docker-compose.yml sets extra_hosts for it.
    baseUrl: 'http://ollama:11434/v1',
    fallbackUrl: 'http://host.docker.internal:11434/v1',
    needsKey: false,
    servesEmbeddings: true,
    servesSpeech: false,
    keyPrefixes: [],
    note: 'Nothing leaves your machine, and you manage the models in Ollama.',
    defaults: { llm: 'llama3.2:3b', embed: 'nomic-embed-text', vision: 'llama3.2-vision', speech: '' },
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    servesEmbeddings: true,
    servesSpeech: true,
    speechPerMinute: 0.0045,
    keyPrefixes: ['sk-proj-', 'sk-svcacct-'],
    note: 'Needs API credit — a ChatGPT subscription is a different thing.',
    keyUrl: 'https://platform.openai.com/api-keys',
    // Check a new default for what it bills an image, not only per token:
    // gpt-4o-mini cost ~25.5k tokens for a 540×960 reel cover, and a 1,800-post
    // Instagram import spent ~$4 of a $5 cap on cover frames alone. It and
    // gpt-4.1-mini, the defaults until 2.0, are switched off on 2027-01-14;
    // OpenAI names gpt-6-luna as the replacement for both (core/db/settings.ts moves installs over).
    defaults: { llm: 'gpt-6-luna', embed: 'text-embedding-3-small', vision: 'gpt-6-luna', speech: 'gpt-transcribe' },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true,
    servesEmbeddings: true,
    servesSpeech: true,
    speechPerMinute: 0.0045,
    keyPrefixes: ['sk-or-'],
    note: 'One key for models from many companies, billed in one place.',
    keyUrl: 'https://openrouter.ai/settings/keys',
    // Its embedding models are NOT in GET /v1/models, which lists chat models
    // only; they live behind their own path, which the provider probes as well
    // so the embedding field offers the thirty-odd real answers rather than
    // four hundred wrong ones. Verify with:
    //   curl -s https://openrouter.ai/api/v1/embeddings/models | jq '.data[].id'
    embeddingsPath: '/embeddings/models',
    defaults: {
      llm: 'openai/gpt-6-luna',
      embed: 'openai/text-embedding-3-small',
      vision: 'openai/gpt-6-luna',
      speech: 'openai/gpt-transcribe',
    },
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    needsKey: true,
    servesEmbeddings: true,
    servesSpeech: false,
    // AI Studio has made only the second kind since 2026-05-28. Google's page
    // does not give its prefix; its users' reports do.
    keyPrefixes: ['AIza', 'AQ.'],
    note: 'Has a free allowance.',
    keyUrl: 'https://aistudio.google.com/api-keys',
    defaults: {
      llm: 'gemini-3.5-flash-lite',
      embed: 'gemini-embedding-2',
      vision: 'gemini-3.5-flash-lite',
      speech: '',
    },
  },
  {
    id: 'claude',
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    needsKey: true,
    servesEmbeddings: false,
    servesSpeech: false,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPrefixes: ['sk-ant-'],
    note: 'Max, Ultra and Team plans include monthly API credits. Claim them on claude.ai, in Settings, Billing.',
    defaults: { llm: 'claude-haiku-5-5', vision: 'claude-haiku-5-5', embed: '', speech: '' },
  },
]

// Nullable on purpose: getAiConfig() reports providerId: null whenever the
// endpoint came from KOTHAI_AI_BASE_URL or was typed in Settings, and
// that path must resolve to "no catalogue entry", not throw.
export function findEndpoint(id: string | null | undefined): Endpoint | null {
  return ENDPOINTS.find(e => e.id === id) || null
}

export const endpointAt = (baseUrl: string | null): Endpoint | null =>
  ENDPOINTS.find(e => e.baseUrl === baseUrl || (e.fallbackUrl && e.fallbackUrl === baseUrl)) ?? null
