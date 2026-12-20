---
name: add-route
description: Add an HTTP route to the server. Use when adding an API endpoint, a new handler, or extending apps/server/routes/.
---

# Add a route

Three things happen: write the handler, write a test that fails against the
unregistered route, then register it and watch that same test pass.

## 1. The handler

Add a named `handleX` export to `apps/server/routes/<area>.ts` (create the file if
the area is new). The handler takes only what it needs, in this order:

- `req: IncomingMessage` — only if it reads a JSON body (then it is `async`)
- `res: ServerResponse` — always
- `url: URL`, `url.searchParams`, or a path param the router already extracted

Real examples: `handleItems(res, url)`, `handleItem(res, id)` and
`handleUpdateItem(req, res, id)` in `apps/server/routes/items.ts`.

- **A body** is read with `readBodyAs(req, bodies.<name>)`, and its shape is a
  schema in `packages/api/src/requests.ts`. A wrong one never reaches the
  handler: the router answers 400 and names the field.
- **An answer** goes out with `json(res, 200, body)`, where `body` has its type
  from `packages/api/src/types.ts`. Items, spaces and chats are turned into what
  is sent by `routes/wire.ts`.
- **A refusal** is `fail(res, status, code, message)`. The code is listed in
  `docs/api.md`.

## 2. Registration

The `routes` table in `apps/server/router.ts` is the **only** place routes
register. Import the handler at the top and add one row:

```js
['PATCH', '/api/v1/items/:id', c => handleUpdateItem(c.req, c.res, c.params.id)],
```

`:id` arrives decoded in `c.params`. Then add a method for it to
`packages/api/src/client.ts`: `test/packages/api-routes.test.ts` fails for a
route without one, and for a method without a route.

## 3. Auth

Auth: nothing to do. The gate sits above every route in `router.ts`
(`if (PASSWORD && (await authGate(...))) return`, before the table is read), so
handlers never check auth themselves. If you find yourself writing an auth
check inside a handler, the gate was misread — remove it and register the
route normally.

Only `GET /api/health` and `GET /api/v1/info` are in front of the gate. Both stay
silent about the install (no counts, no config, just `{ ok: true }`). Health
is there deliberately: the container healthcheck carries no credentials,
and if it sat behind the gate a healthcheck would get 401'd and the
orchestrator would restart-loop the container forever.
Do not add another route in front of the gate without the same justification.

## 4. The test

Add `test/server/routes/<area>-route.test.ts` (or extend the existing file
for that area). `call` from `test/helpers/call.ts` sends one request through the
real router:

```ts
const r = await call('PATCH', `/api/v1/items/${id}`, { note: 'mine' })
assert.equal(r.status, 200)
```

Write the test first and run it against the unregistered route — it should
fail (import error or wrong status) before you wire step 2, and pass after.
That gap is what proves the route is actually reachable, not just that the
handler function works in isolation.

## 5. Finish

```
pnpm test
```

## Worked example

`apps/server/routes/items.ts` + `test/server/routes/items-route.test.ts`.
