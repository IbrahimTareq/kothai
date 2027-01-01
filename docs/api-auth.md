# Auth

Every route needs a signed-in browser or a key, except `GET /api/health`, `GET /api/v1/info`, and the eight ways in: setup, sessions, password, the reset page, `phone-codes/use`, `GET /connect`, `invites/accept` and `GET /join`, all below.

## POST /api/v1/setup

Creates the owner's account on an install that has none, and signs this browser in: `{ code, email, password }`. `code` is `KOTHAI_SETUP_CODE`, or the one in the server's log. The password needs 8 characters at least.

| Answer | When |
|---|---|
| `403 bad_code` | The wrong code. Five lock setup for 15 minutes |
| `429 rate_limited` | Setup is locked. `Retry-After` says for how long |
| `409 already_set_up` | There is an account already |

`GET /api/v1/info` answers `setupNeeded: true` until then. It also gives `apiVersion`, `minClientVersion` and `signIn`, to anyone.

**Upgrading from 1.x with `KOTHAI_PASSWORD` set:** that password is accepted as the code, and may stay the password. The page asks only for an email.

## POST /api/v1/sessions

Signs in. Sets a session cookie on success, which lasts a year from its last use.

<TypeTable
  type={{
    email: {
      description: 'The email the account was created with',
      type: 'string',
      required: true,
    },
    password: {
      description: 'Its password',
      type: 'string',
      required: true,
    },
    keyName: {
      description: 'Answer with a new key of this name instead of a cookie. 1 to 100 characters',
      type: 'string',
    },
    scope: {
      description: 'With `keyName`, what the key opens',
      type: '"save" | "full"',
      default: 'save',
    },
  }}
/>

With `keyName`, the answer is `{ key, token }`, as from `POST /api/v1/keys`, and no cookie is set. This is how an app gets a key from an email and password. The Kothai app asks for a `full` one, to show the library. It is listed and removed in **Settings → Phone & keys** like any other.

A wrong email and a wrong password get the same answer, `401 bad_credentials`. Ten failures in 15 minutes from one address, or for one account, answer `429 rate_limited` with `Retry-After`.

From a script, use a key instead of signing in.

## DELETE /api/v1/sessions/current

Signs this browser out: ends its session and clears the cookie.

## Keys

A key lets a script, an iOS Shortcut or the phone reach Kothai without signing in. Make one in **Settings → Phone & keys**. It is shown once; Kothai keeps only its hash. Send it as a bearer token:

```bash
curl -X POST https://kothai.example.com/api/v1/items \
  -H "Authorization: Bearer $KOTHAI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/article"}'
```

A key has one of three scopes:

| Scope | Opens |
|---|---|
| `save` | `POST /api/v1/items` and nothing else. It cannot read, export, change or delete anything, nor make keys. A leaked one costs junk links, not the library |
| `full` | Everything a browser signed in as the same person can do |
| `mcp` | `POST /mcp`, the connector for assistants such as Claude, and nothing else. It can search and read the library but not change it. It alone may also be sent in the path, as `POST /mcp/<key>`. Made only here, never by signing in. See [Connect an assistant](mcp.md) |

Keys never expire. Removing one stops it at once. Setting a new password leaves keys working.

The `Content-Type: application/json` header is required, the same as for every request that changes data (a restore's `application/octet-stream` is the one other type accepted).

**Upgrading:** the capture token of 1.x becomes a `save` key named "Capture token" at the first start, and keeps working. Before 2.0, saving was `POST /api/save` with `{"text":"…"}`. That address is gone: change the address and the field.

### GET /api/v1/keys

Lists your own keys: `[{ id, name, scope, createdAt, lastUsedAt }]`. `lastUsedAt` is right to the hour. Never returns a key itself.

### POST /api/v1/keys

Takes `{ name, scope }`. Returns `{ key, token }`: `token` is the key, in the only response that ever carries it.

### DELETE /api/v1/keys/:id

Removes a key. `404 not_found` if there is no such key.

## Connecting a phone

A signed-in browser makes a one-time code, and the phone swaps it for a key without a password being typed on it.

### POST /api/v1/phone-codes

Takes nothing. Returns `{ code }`. The code works once, for 5 minutes, and making another ends the one before it. A `save` key cannot make one.

### GET /connect

The page the QR opens in the phone's own camera, at `/connect#<code>`: it leads into the app. It is the same for everyone and never sees the code, which a browser does not send after a `#`.

### POST /api/v1/phone-codes/use

What the phone sends, with nobody signed in: `{ code, keyName }`, `keyName` of 1 to 100 characters. The answer is `{ key, token }`, as from `POST /api/v1/keys`, and the key is a `full` one. A code that was used, replaced or has expired answers `410 code_expired`.

## People

The owner can invite others to the library. They all see and change the same items and spaces. Keys and chats are each person's own. `GET /api/v1/status` says who is asking, as `account: { email, owner }`.

Someone who was invited gets `403 owner_only` from the routes in this section other than `invites/accept`, and from `/settings`, `/usage`, `/backups`, `/restore`, `/export`, `/wipe`, `/jobs/relabel-all`, `/jobs/read-saved` and `DELETE /trash`.

### GET /api/v1/members

Returns `{ members: [{ id, email, owner, joinedAt }], invites: [{ id, createdAt, expiresAt }] }`, the owner first. `invites` are those not used yet.

### DELETE /api/v1/members/:id

Removes someone: their browsers and keys stop working at once, and their chats are deleted. What they saved stays. `404 not_found` for the owner.

### POST /api/v1/invites

Takes nothing. Returns `{ invite, token }`. The link to send is `<your address>/join#<token>`. It works once, for seven days, and the token is never shown again.

### DELETE /api/v1/invites/:id

Cancels an invitation.

### POST /api/v1/invites/accept

What the link's page sends, with nobody signed in: `{ token, email, password }`. Creates the person's account and signs this browser in.

| Answer | When |
|---|---|
| `410 bad_link` | The invitation was used or cancelled, or has expired |
| `409 email_taken` | That email has an account here. The link still works |
| `400 invalid_input` | Not an email, or a password under 8 characters. The link still works |

## PUT /api/v1/account/password

Changes your own password: `{ current, password }`. Signs out your other browsers; keys keep working. A wrong `current` answers `403 wrong_password`, and ten of them in 15 minutes `429 rate_limited`.

## Forgotten password

Get a one-time link, good for an hour, in one of three ways:

```bash
kothai reset-password
```

```bash
docker exec kothai node apps/server/cli.ts reset-password
```

For someone you invited, add their email: `kothai reset-password anna@example.com`. The `kothai` command does this only if the installer was last run on a version that has invitations; `docker exec` always works.

Or, where there is no shell (Railway), set `KOTHAI_RESET_PASSWORD=1` and restart: the owner's link is in the log at every start until you remove the variable. Older installs get `kothai reset-password` by running the installer again.

The link opens `/reset`, which asks for a new password. Setting it signs every browser out; keys keep working.

While nobody has created an account there is nothing to reset: the command says so, and the setup link is in the log.

### POST /api/v1/password

What the link's page sends: `{ token, password }`. `token` is the part of the link after `#`. The password needs 8 characters at least. A used or expired link answers `410 bad_link`. Signs this browser in.

## GET /api/health

Unauthenticated health check. Returns `{ ok: true }`.
