# Kothai — multi-arch image (build with --platform linux/arm64 for a Raspberry Pi)
#
# Two stages:
#   1. client  — build the TypeScript + Vite frontend into /app/dist (needs devDeps)
#   2. runtime — plain Node server that serves the built ./dist
# The build step lives entirely in the throwaway client stage, so the runtime
# image stays lean. The runtime stage starts as root to repair volume ownership,
# then drops to uid 1000 (see docker/entrypoint.ts). Inference is never in the
# image: every AI role goes to an OpenAI-compatible endpoint (Ollama included).

# The Node major every stage builds on. A global ARG (declared before the first
# FROM) is in scope for all of them. The default is kept in step with .nvmrc and
# CI asserts they agree, because a version split between local, CI and the image
# is exactly what hid a broken test suite for over a week. CI passes the value
# read from .nvmrc explicitly; `docker build .` on its own uses this default.
ARG NODE_VERSION=24

# ─────────────────────────── Stage 1: build the client ───────────────────────
FROM node:${NODE_VERSION}-trixie-slim AS client
# Corepack installs the exact pnpm pinned by package.json's "packageManager",
# so image and CI resolve dependencies identically. The prompt is disabled
# because there is no TTY to answer it.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
# .npmrc carries node-linker=hoisted, which gives pnpm an npm-style flat
# node_modules.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/api/package.json ./packages/api/package.json
RUN pnpm install --frozen-lockfile
COPY tsconfig.json vite.config.ts index.html ./
COPY apps/web ./apps/web
# @kothai/api is a workspace link whose source Vite bundles.
COPY packages/api/src ./packages/api/src
COPY public ./public
# build:client is the bundler alone; `pnpm run build` is the full gate (biome,
# token lint, both typechecks) and must never run here. It has broken the image
# twice: 8ca5afb had to ship scripts/ in for lint-tokens.mjs, and 765cbf4 added
# `biome check .` — which then failed on 295 files because biome.json is not in
# this stage, and would have failed again on tsconfig.server.json/server/.
# CI (ci.yml) and `pnpm test` own the gate; the image only needs a bundle.
RUN pnpm run build:client  # → /app/dist (index.html + hashed assets + fonts/logos)

# ─────────────────────────── Stage 2: runtime ────────────────────────────────
# Kept named so CI and Railway can say `--target runtime` explicitly, and so a
# stage added below it later cannot silently become the default build.
FROM node:${NODE_VERSION}-trixie-slim AS runtime

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# yt-dlp, the one way Instagram and TikTok posts are read (lib/ytdlp.ts). Bump
# YTDLP_VERSION and both hashes (from that release's SHA2-256SUMS) with EVERY
# Kothai release: a 9-month-old yt-dlp failed on every Instagram reel (research
# note, 2026-12-23). It must be one of these standalone builds: they bundle
# curl_cffi, without which yt-dlp never calls Instagram's API. Fetched with
# node: the slim base has no curl, as the HEALTHCHECK below says.
# Only BuildKit sets TARGETARCH. The legacy builder (DOCKER_BUILDKIT=0, or a
# Pi's docker.io without buildx) left it empty and a build from source failed
# with "no yt-dlp for TARGETARCH ''"; there the base image is the machine's own,
# so dpkg names the same architecture.
ARG TARGETARCH
ARG YTDLP_VERSION=2026.12.12
RUN case "${TARGETARCH:-$(dpkg --print-architecture)}" in \
      amd64) file=yt-dlp_linux sum=57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a ;; \
      arm64) file=yt-dlp_linux_aarch64 sum=13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a ;; \
      *) echo "no yt-dlp for architecture '${TARGETARCH:-$(dpkg --print-architecture)}'" >&2; exit 1 ;; \
    esac \
 && node -e "fetch(process.argv[1]).then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); require('node:fs').writeFileSync('/tmp/yt-dlp', Buffer.from(await r.arrayBuffer())) })" \
      "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/$file" \
 && echo "$sum  /tmp/yt-dlp" | sha256sum -c - \
 && install -m 755 /tmp/yt-dlp /usr/local/bin/yt-dlp \
 && rm /tmp/yt-dlp

# ffmpeg pulls the frames extract reads from a post's video (lib/frames.ts).
# Debian's build, approved 2026-12-23. No recommends: they pull an X stack.
# From trixie: bookworm's was never fixed for CVE-2026-8461, where a crafted
# video corrupts its memory, and these videos are strangers'.
# Then out go the graphics drivers it depends on, and the compiler they carry:
# 62 MB of every download, for a graphics card no server here has. An image
# built on this one has to run `apt-get -f install` before it can add packages.
#
# tini is process 1. Node reaps no orphans, and a killed yt-dlp leaves its child
# behind (lib/ytdlp.ts): those piled up wherever `init: true` could not be set,
# Railway and the installer's container among them.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tini \
 && dpkg --purge --force-depends mesa-libgallium libllvm19 libz3-4 \
 && rm -rf /var/lib/apt/lists/*

# Runtime deps only (--prod) — react/vite/typescript were build-time only and
# are already baked into ./dist. No native deps to compile here, so nothing
# these install can SIGILL on a Pi (yt-dlp above is picked per architecture).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/api/package.json ./packages/api/package.json
# pnpm itself and its store are of no use once this is done: 32 MB.
RUN pnpm install --prod --frozen-lockfile && rm -rf /root/.cache /root/.local

COPY apps/server ./apps/server
# The server checks every request against the schemas in here (requests.ts), so
# without this folder it fails to start.
COPY packages/api/src ./packages/api/src
COPY docker/entrypoint.ts ./docker/entrypoint.ts
# Built client (Vite already copied public/ — fonts + logos — into dist)
COPY --from=client /app/dist ./dist

# Notes and uploads live in /app/data: mount it, or they go with the container.
# No VOLUME line, and no cache mounts above: Railway builds this same file and
# refuses the first, and needs its own service id in the second.

RUN chown node:node /app

# glibc gives each thread its own pool and hands little back, so the memory of
# every decoded picture stayed: 50 to 90 MB on a 1,900-item library.
ENV MALLOC_ARENA_MAX=2

ENV PORT=5173
EXPOSE 5173

# Liveness only. /api/health, not /api/v1/status: the healthcheck carries no
# credentials, and /api/v1/status sits behind the sign-in gate, so it would
# answer 401 and restart-loop the container. The "no AI configured" install
# is healthy too.
# `node -e` because curl/wget are not guaranteed in the slim base.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5173)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Starts as root to repair volume ownership, then execs the server as uid 1000.
# Without tini's -s, though it warns in the log of a compose file that still says
# `init: true`: with it tini would not start at all under QEMU's emulation.
ENTRYPOINT ["tini", "--", "node", "docker/entrypoint.ts"]
