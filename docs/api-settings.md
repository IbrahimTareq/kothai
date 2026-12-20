# Settings

Model selection, status, and first-run configuration.

## GET /api/v1/status

Returns AI state. If `configured: false`, show the first-run model picker.

`ai.keywordOnly` is true when the embedding role is off, or while the whole library is being indexed for a new embedding model. Ask then finds by words only. The board always does. `ai.upgradeNeeded` is true on an install upgraded from on-device models that has no endpoint connected yet.

## GET /api/v1/settings

Returns the current model selection and endpoints.

<TypeTable
  type={{
    models: {
      description: 'The model name each role uses. Empty turns the role off.',
      type: '{ llm, embed, vision }',
    },
    endpoints: {
      description: 'Per role (llm, vision, embed): { configured, host, inherited, providerId }. inherited is true when the role uses the shared endpoint, and also when it has no URL at all. providerId is the catalogue entry, or null.',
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
      description: 'The provider tiles offered in the picker.',
      type: 'array',
    },
  }}
/>

## PATCH /api/v1/settings

Names the models: `{ "models": { "llm": "…" } }`. A role left out keeps its model; an empty name turns it off.

## PUT /api/v1/settings/ai

Connects a service: `{ endpoint: { baseUrl, apiKey?, providerId? }, models?, role? }`. Pass `role` (`embed` or `vision`) to give that role a service of its own; leave it out for the shared one.

## DELETE /api/v1/settings/ai

Forgets the key. With `role`, forgets only that role's own service, and it goes back to the shared one.

Both return `409 env_managed` when environment variables set the service.

## POST /api/v1/settings/ai/test

Tries `{ baseUrl, apiKey?, providerId? }` without saving it. Answers `{ ok, models, baseUrl }`, where `baseUrl` is the address that answered, or `{ ok: false, error }`.

## POST /api/v1/setup

Ends first run. Send `{ "skip": true }` to go without AI, or `{ "models": { … } }`. Returns `409 already_configured` afterwards.

## Telegram

`GET`, `PUT` and `DELETE /api/v1/settings/telegram` read, connect (`{ botToken }`) and disconnect the bot. All answer `{ connected, botUsername, boundChatId, pairingCode }`, never the token.

## Background work

| Endpoint | Description |
|---|---|
| `GET /api/v1/jobs` | `{ waiting, running, failed, count, estimate }`. `count` is how many items were saved before there was a model to read them |
| `POST /api/v1/jobs/retry` | Try what failed again |
| `POST /api/v1/jobs/prioritize` | `{ ids }`: fetch these first |
| `POST /api/v1/jobs/read-saved` | Have the models read those `count` items |
| `POST /api/v1/jobs/relabel-all` | Label the whole library again, except tags you edited |
| `GET /api/v1/usage?days=30` | What the models were used for, and what it cost |
