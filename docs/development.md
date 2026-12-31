# Development

## Setup

You need Node 24 (see [`.nvmrc`](../.nvmrc)).

```bash
git clone https://github.com/IbrahimTareq/kothai.git
cd kothai
corepack enable
pnpm install
git config --local core.hooksPath .githooks   # checks commit messages
pnpm dev
```

Open `http://localhost:5174`. Port 5173 is the API, and shows the last production build.

To read Instagram and TikTok posts, also install yt-dlp and ffmpeg (`brew install yt-dlp ffmpeg`).

## Commands

| | |
|---|---|
| `pnpm dev` | The server on `:5173` and the web app on `:5174` |
| `pnpm start` | Build, then serve on `:5173` as production does |
| `pnpm dev:site` | The docs site on `:5175` |
| `pnpm test` | Lint, token check, shape check, then the tests. About 5 seconds |
| `pnpm build` | Lint, token check, typecheck, then the production build |
| `pnpm build:extension` | The [browser extension](extension.md), into `apps/extension/dist` |
| `pnpm format` | Fix formatting |

The server has no build step. Node runs the TypeScript directly and never checks the types, so `pnpm test` can pass with a type error. Run `pnpm typecheck` too.

## Tests

`test/client/` mirrors `apps/web/`, `test/server/` mirrors `apps/server/`, and `test/extension/` runs `apps/extension/` against the server. They use `node:test`, with no browser and no running server.

```bash
node --test test/server/ai/roles.test.ts   # one file
node --test --test-name-pattern="embed"    # by name
```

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
