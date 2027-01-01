# Settings

Model selection, status, and first-run configuration.

## GET /api/v1/status

Returns AI state, and who is asking: `account` is `{ email, owner }`. `configured` is false until first run has connected an AI service or skipped it.

`ai.keywordOnly` is true when the embedding role is off, or while the whole library is being indexed for a new embedding model. Ask then finds by words only. The board always does. `ai.upgradeNeeded` is true on an install upgraded from on-device models that has no endpoint connected yet. Someone the owner invited always gets `false` for it, and `null` for `backupFailure`: only the owner can act on them.

`networkAddress` is `KOTHAI_NETWORK_ADDRESS`, where other devices on the same network open Kothai, or null.

Every route below is the owner's alone. Anyone else gets `403 owner_only`.

## GET /api/v1/settings

Returns the current model selection and endpoints.

<TypeTable
  type={{
    models: {
      description: 'The model name each role uses. Empty turns the role off.',
      type: '{ llm, embed, vision, speech }',
    },
    endpoints: {
      description: 'Per role (llm, vision, embed, speech): { configured, host, inherited, providerId }. inherited is true when the role uses the shared endpoint, and also when it has no URL at all. providerId is the catalogue entry, or null.',
      type: 'Record<role, object>',
    },
    endpoint: {
      description: 'The same as endpoints.llm.',
      type: 'object',
    },
    envModels: {
      description: 'The model name each role has pinned by environment variable. Settings shows these read-only.',
      type: 'Partial<Record<role, string>>',
    },
    source: {
      description: "'env' when any KOTHAI_AI_*_BASE_URL is set, 'file' for an endpoint connected in the app, 'none' otherwise. In env mode every endpoint route returns 409.",
      type: "'env' | 'file' | 'none'",
    },
    catalogue: {
      description: 'The services Kothai knows, with where to get a key for each.',
      type: 'array',
    },
  }}
/>

## PATCH /api/v1/settings

Names the models: `{ "models": { "llm": "…" } }`. A role left out keeps its model; an empty name turns it off. `{ "configured": true }` ends first run without connecting anything. When the environment sets the service and no model has been named, it also picks them; Kothai does the same at each start.

## PUT /api/v1/settings/ai

Connects a service. Finds out whose key it is, picks the models, makes one small test call, and only then saves.

| Send | To connect |
|---|---|
| `{ key }` | The service the key belongs to |
| `{ key, providerId }` | A key Kothai can't place: say whose it is (`openai`, `openrouter`, `gemini`, `claude`) |
| `{ providerId: "ollama-local" }` | Ollama |
| `{ baseUrl, key? }` | An OpenAI-compatible address of your own |

Add `role` (`embed`, `vision` or `speech`) to give that role a service of its own; leave it out for the shared one.

Answers `{ provider, pictures, search, missing }`: whether pictures are described, whether Ask can search by meaning, and the models an Ollama lacks. Or `400`, with nothing saved:

| Code | Meaning |
|---|---|
| `unknown_key` | Kothai can't tell whose key it is, and has sent it nowhere. Send it again with `providerId` |
| `key_refused` | The service said no |
| `no_credit` | The key is right, but the account is out of credit or over its limit |
| `model_missing` | The service doesn't have the model, or won't use it for this. Up to three are tried at an Ollama or an address of your own |
| `unreachable` | No proper answer |

## DELETE /api/v1/settings/ai

Forgets the key. With `role`, forgets only that role's own service, and it goes back to the shared one.

Both return `409 env_managed` when environment variables set the service.

## GET /api/v1/settings/ai/ollama

Answers `{ found }`: whether an Ollama answers at either address Kothai looks at. Saves nothing.

## Background work

| Endpoint | Description |
|---|---|
| `GET /api/v1/jobs` | `{ waiting, running, failed, count, estimate, old, oldEstimate }`. `count` is how many items were saved before there was a model to read them, `old` how many were never checked for the places, links and the rest they name |
| `POST /api/v1/jobs/retry` | Try what failed again |
| `POST /api/v1/jobs/prioritize` | `{ ids }`: fetch these first |
| `POST /api/v1/jobs/read-saved` | Have the models read those `count` items, or with `?old=1` check the `old` ones |
| `POST /api/v1/jobs/relabel-all` | Label the whole library again, except tags you edited |
| `GET /api/v1/usage?days=30` | What the models were used for, and what it cost |
