# Auth

Every route needs a signed-in browser or a key, except `GET /api/health`, `GET /api/v1/info`, and the three ways in below.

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
  }}
/>

A wrong email and a wrong password get the same answer, `401 bad_credentials`. Ten failures in 15 minutes from one address, or for one account, answer `429 rate_limited` with `Retry-After`.

**Upgrading from 1.x with `KOTHAI_PASSWORD` set:** the first sign-in takes any email with the password you already use. That creates the account, keeping the password, and from then on `KOTHAI_PASSWORD` is ignored.

From a script, use a key instead of signing in.

## DELETE /api/v1/sessions/current

Signs this browser out: ends its session and clears the cookie.

## Keys

A key lets a script, an iOS Shortcut or the phone reach Kothai without signing in. Make one in **Settings → Keys**. It is shown once; Kothai keeps only its hash. Send it as a bearer token:

```bash
curl -X POST https://kothai.example.com/api/v1/items \
  -H "Authorization: Bearer $KOTHAI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/article"}'
```

A key has one of two scopes:

| Scope | Opens |
|---|---|
| `save` | `POST /api/v1/items` and nothing else. It cannot read, export, change or delete anything, nor make keys. A leaked one costs junk links, not the library |
| `full` | Everything a signed-in browser can do |

Keys never expire. Removing one stops it at once. Setting a new password leaves keys working.

The `Content-Type: application/json` header is required, the same as for every request that changes data (a restore's `application/octet-stream` is the one other type accepted).

**Upgrading:** the capture token of 1.x becomes a `save` key named "Capture token" at the first start, and keeps working. Before 2.0, saving was `POST /api/save` with `{"text":"…"}`. That address is gone: change the address and the field.

### GET /api/v1/keys

Lists keys: `[{ id, name, scope, createdAt, lastUsedAt }]`. `lastUsedAt` is right to the hour. Never returns a key itself.

### POST /api/v1/keys

Takes `{ name, scope }`. Returns `{ key, token }`: `token` is the key, in the only response that ever carries it.

### DELETE /api/v1/keys/:id

Removes a key. `404 not_found` if there is no such key.

## Forgotten password

Get a one-time link, good for an hour, in one of three ways:

```bash
kothai reset-password
```

```bash
docker exec kothai node apps/server/cli.ts reset-password
```

Or, where there is no shell (Railway), set `KOTHAI_RESET_PASSWORD=1` and restart: the link is in the log at every start until you remove the variable. Older installs get `kothai reset-password` by running the installer again.

The link opens `/reset`, which asks for a new password. Setting it signs every browser out; keys keep working.

While nobody has created an account, Kothai prints such a link at every start, and its page also asks for the email. That is how a new install is opened.

### POST /api/v1/password

What the link's page sends: `{ token, password, email? }`. `token` is the part of the link after `#`. `email` is required while there is no account, and refused once there is. The password needs 8 characters at least. A used or expired link answers `410 bad_link`. Signs this browser in.

## GET /api/health

Unauthenticated health check. Returns `{ ok: true }`.
