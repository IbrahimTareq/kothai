# Auth

Only active when `KOTHAI_PASSWORD` is set.

## POST /api/v1/sessions

Signs in. Sets a session cookie on success.

<TypeTable
  type={{
    password: {
      description: 'The password set via KOTHAI_PASSWORD',
      type: 'string',
      required: true,
    },
  }}
/>

## DELETE /api/v1/sessions/current

Signs out: clears the session cookie.

## Capture token

A token for saving links without a session, from a script or an iOS Shortcut. Create it in **Settings → Capture token**. It is shown once; Kothai keeps only its hash.

The token works for `POST /api/v1/items` and nothing else. It cannot read, export, change or delete anything, and it cannot create or revoke tokens. Regenerating it revokes the old one.

```bash
curl -X POST https://kothai.example.com/api/v1/items \
  -H "Authorization: Bearer $KOTHAI_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/article"}'
```

The `Content-Type: application/json` header is required, the same as for every request that changes data (a restore's `application/octet-stream` is the one other type accepted).

**Upgrading:** before 2.0 this was `POST /api/save` with `{"text":"…"}`. That address is gone: a Shortcut that still uses it gets an error naming the new one, and nothing is saved. Change the address and the field. The token stays the same.

### GET /api/v1/capture-token

Returns `{ exists, gated }`. `gated` is whether `KOTHAI_PASSWORD` is set; without it, saving needs no token at all. Never returns the token.

### POST /api/v1/capture-token

Creates a token, replacing any existing one. Returns `{ exists, gated, token }` — the only response that ever carries it.

### DELETE /api/v1/capture-token

Revokes the token. Returns `{ exists, gated }`.

## GET /api/health

Unauthenticated health check. Returns `{ ok: true }`.
