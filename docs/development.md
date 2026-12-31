# Development

Setup, commands, tests, and recipes for common extensions.

## Setup

```bash
git clone https://github.com/IbrahimTareq/kothai.git
cd kothai
corepack enable          # provides the pnpm version pinned in package.json
pnpm install
git config --local core.hooksPath .githooks   # commit-msg runs commitlint
```

Node **24** is pinned in [`.nvmrc`](../.nvmrc) and matched by CI and the Dockerfile.

Reading Instagram and TikTok posts needs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org) on your PATH (`brew install yt-dlp ffmpeg`). The Docker image brings its own.

## Commands

| | |
|---|---|
| `pnpm dev` | Node server on `:5173` **and** Vite with HMR on `:5174`, concurrently. **This is the one you want.** |
| `pnpm start` | Full build, then serve on `:5173`. What production does. |
| `pnpm dev:site` | The docs site alone on `:5175`. |
| `pnpm build` | Biome → token lint → typecheck → Vite build. |
| `pnpm test` | Biome → token lint → shape lint → the test suite. ~5s. |
| `pnpm typecheck` | `tsc --noEmit` over both projects. |
| `pnpm lint` | Biome check alone. |
| `pnpm format` | Apply formatting. Biome decides style. |

`build` runs Biome, the token lint, and both typechecks. `test` runs that same pass plus the shape ratchet before the suite, so a red `pnpm test` can mean a lint or shape failure, not just a failing test.

## The two ports

```
:5174  Vite    → HMR, serves apps/web/ from source, proxies /api ─┐
                                                                │
:5173  Node    → owns /api, and serves ./dist in production ←───┘
```

Develop against **5174**. Open **5173** to check what a production build actually looks like.

## TypeScript

There is **no build step on the server**. `node apps/server/index.ts` runs the source directly. Node strips the types at load and never checks them. The compiler is a separate gate (`pnpm typecheck`) over two projects:

| | |
|---|---|
| `tsconfig.json` | `apps/web/` with DOM libs, JSX, `moduleResolution: bundler`. Vite owns the bundle. |
| `tsconfig.server.json` | `apps/server/`, `test/server/`, `scripts/`, `docker/` with node libs, `moduleResolution: nodenext`. Nothing here is ever compiled. |

## Releasing

Each push to `main` updates two release pull requests, one for the server and one for the app. Merging the server's tags the version, writes `CHANGELOG.md`, and tests, builds and publishes the image, all in one run of the **Release Please** workflow. If only the image failed, re-run its failed jobs there. The app's is described in [its README](../apps/mobile/README.md#releasing).

## App and server versions

The stores update the app by itself and a self-hosted server waits for its owner, so each has to work with an older or newer other.

- Within an API number, changes only add. A feature the server lacks is hidden or says
  "Update Kothai on your server".
- The server release goes out before the app release that needs it.
- The server keeps accepting a save from any app version ever released, even after
  `minClientVersion` goes up. Saves are sent by native code that does not check versions,
  and one that Kothai refuses is removed from the waiting list.
- `minClientVersion` goes up only when old apps would break, and only once the app that
  copes has been live in both stores for 30 days.

## The test suite

Plain `node:test`, about five seconds, no browser and no running server.

```bash
pnpm test                                     # everything
node --test test/server/ai/roles.test.ts      # one file
node --test --test-name-pattern="embed"   # by name
```

`test/client/` mirrors `apps/web/` and `test/server/` mirrors `apps/server/`:

```
test/
├─ client/          pure client modules: layout, router, markdown, source, pager
└─ server/
   ├─ ai/           facade, prompts, normalise, circuit, usage log
   │  └─ providers/ the remote provider and its contract test
   ├─ core/         the job runner
   │  └─ db/        stores, job list, moving an old library
   ├─ data/         tags, vectors, board filters, settings files
   ├─ find/         what a search of the board and a question find
   ├─ understand/   what happens to an item after it is saved
   ├─ import/       importers (Instagram, TikTok, Pocket, Raindrop, Omnivore, mymind)
   ├─ lib/          auth, ssrf, zip, tags, http
   └─ routes/       each route's handler, and what is sent
```

