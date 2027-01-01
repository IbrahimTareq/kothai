# HTTP API

Kothai exposes a JSON API on the same port as the UI. The web app uses nothing else, so whatever it can do, you can.

## Base URL

```
http://localhost:5173/api/v1
```

Everything is under `/api/v1`, except the health check at `/api/health`.

## Authentication

Every route needs the session cookie from [`POST /sessions`](/docs/reference/api/api-auth) or a key sent as `Authorization: Bearer …`, except `/api/health`, `/api/v1/info` and the ways in ([creating the account, signing in, an invitation, and a link to set a password](/docs/reference/api/api-auth)). A `save` key opens `POST /items` alone; a `full` key opens everything.

## Content types

Requests and responses are `application/json`. Any request that changes data must say so in its `Content-Type`, even with no body. [`POST /restore`](/docs/reference/api/api-backup) is the one exception: it takes the backup file itself, as `application/octet-stream`.

## Errors

Every failure is `{ "error": "<message>", "code": "<code>" }`. Branch on `code`; the message is for people and may change.

| Status | `code` | When |
|---|---|---|
| 400 | `bad_json` | The body is not valid JSON |
| 400 | `invalid_input` | A field is missing or of the wrong kind. The message names it |
| 400 | `nothing_to_update` | A change that changes nothing |
| 400 | `links_only` | Saving something that is not a link |
| 400 | `bad_address` | The address itself cannot be read |
| 400 | `bad_cursor` | `cursor` or `since` is not one this server gave out, or the library has been replaced since |
| 400 | `bad_image`, `bad_import`, `import_source_mismatch`, `bad_backup`, `bad_token`, `confirm_required` | The route's own refusals |
| 400 | `bad_range`, `not_readable`, `too_many_highlights` | A highlight that is not a passage of the text or is too long, on an item that is not an article, a transcript or a PDF, or past 500 on one item |
| 401 | `auth_required`, `bad_credentials` | No session or key, a `save` key off its one route, or the wrong email or password |
| 410 | `bad_link` | A link to set a password that was used or is more than an hour old, or an invitation that was used, cancelled or is more than a week old |
| 410 | `code_expired` | A phone's code that was used, replaced or is more than five minutes old |
| 404 | `not_found` | No such address, item, space, chat, picture or backup |
| 405 | `method_not_allowed` | The address exists, but not for this method |
| 409 | `llm_off`, `vision_off`, `speech_off` | The model this needs is off |
| 409 | `sorting`, `too_few`, `still_reading` | Saves are being sorted into spaces already, there are under 50, or most are still being read |
| 409 | `no_audio` | There is nothing on this item to transcribe |
| 409 | `no_text` | There is no text on this item to ask about |
| 400 | `unknown_key`, `key_refused`, `no_credit`, `model_missing`, `unreachable` | Connecting an AI service: [what each means](/docs/reference/api/api-settings) |
| 403 | `bad_code` | The wrong setup code |
| 403 | `wrong_password` | The current password given to change it is wrong |
| 403 | `owner_only` | Only the library's owner can do this, not [someone they invited](/docs/reference/api/api-auth) |
| 409 | `env_managed` | Set by environment variables |
| 409 | `already_set_up` | This install has its account |
| 409 | `email_taken` | Joining with an email that has an account here |
| 409 | `backup_in_progress`, `restore_in_progress` | One is already running |
| 415 | `content_type_required` | See Content types |
| 429 | `rate_limited` | Too many wrong passwords, from one address or for one account, or too many wrong setup codes. `Retry-After` says how long |
| 500 | `internal`, `model_failed`, `import_rolled_back`, `backup_failed` | Something went wrong here |
| 503 | `provider_unavailable` | The AI service cannot be reached |

A body over 25 MB (64 MB for an import) gets no answer: the server drops the connection.

Ignore fields, types and codes you don't know. New ones are added without a new version.

## Endpoints

<Cards>
  <Card title="Auth" href="/docs/reference/api/api-auth">
    Create the account, sign in and out, keys, a forgotten password, health
  </Card>
  <Card title="Items" href="/docs/reference/api/api-items">
    Save, list, search, change, delete
  </Card>
  <Card title="Ask" href="/docs/reference/api/api-ask">
    Question answering with retrieval
  </Card>
  <Card title="Chats" href="/docs/reference/api/api-chats">
    Conversation history
  </Card>
  <Card title="Spaces" href="/docs/reference/api/api-spaces">
    Groups of items, and their canvas
  </Card>
  <Card title="Settings" href="/docs/reference/api/api-settings">
    Models, status, background work
  </Card>
  <Card title="Backup" href="/docs/reference/api/api-backup">
    Export, backup, restore, wipe
  </Card>
  <Card title="Import" href="/docs/reference/api/api-import">
    Data imports
  </Card>
</Cards>

## GET /api/v1/info

Needs no session, so an app can learn how to sign in before it does. It says nothing about the library.

```json
{
  "apiVersion": 1,
  "minClientVersion": 1,
  "signIn": ["password"],
  "cloud": false
}
```

`signIn` is `["password"]`: an email and a password, or a key.

To check compatibility: if `minClientVersion` is above the version your app was built for, the app needs updating. If `apiVersion` is below what it needs, the server does. A server from before 2.0 answers `401`, or `200` with a web page: treat both as "update your server".

## GET /api/v1/changes

What changed since you last asked, for keeping a copy in step.

1. Read the [items](/docs/reference/api/api-items) page by page. The first page's `first.since` is your place.
2. From then on, ask `changes?since=<place>`.

| Answer | Meaning |
|---|---|
| `{ cursor, items, deleted, pending, spacesChanged }` | Items added or changed, ids deleted, how many items are still being worked on, and whether to read `/spaces` again. `cursor` is your new place |
| `{ resync: true, cursor }` | Your place can't be answered from: the library was restored or wiped, or you were away for more than 90 days. Read everything again |

Something can arrive both in a page and in a change, so apply changes by id. Your place survives a restart of the server.

## Client

`packages/api` holds the types and a small client with a method for each route. It runs in browsers and React Native.

```ts
const api = createClient({ baseUrl: 'https://kothai.example.com', token, fetch })
const { item } = await api.saveItem({ url: 'https://example.com' })
```

It throws `ApiRequestError` with `status` and `code`. `code` is `network` when there was no usable answer. `fetch` defaults to the global one; the mobile app passes `expo/fetch`, which can stream.
