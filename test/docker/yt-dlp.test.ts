import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// yt-dlp is the one way Instagram and TikTok posts are read, and the server
// only finds it if the image holds it: without it every such save fails with
// "yt-dlp is not installed". No test runs the image, so read the Dockerfile.
const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8')
const runtime = dockerfile.slice(dockerfile.indexOf('AS runtime'))
const clientStage = dockerfile.slice(
  dockerfile.indexOf('AS client'),
  dockerfile.indexOf('FROM', dockerfile.indexOf('AS client')),
)

test('the runtime stage installs a pinned yt-dlp for both architectures, checked by hash', () => {
  assert.match(runtime, /ARG YTDLP_VERSION=\d{4}\.\d{2}\.\d{2}/)
  assert.match(runtime, /yt-dlp_linux\b/) // amd64
  assert.match(runtime, /yt-dlp_linux_aarch64\b/) // arm64 (a Raspberry Pi)
  assert.equal((runtime.match(/\b[0-9a-f]{64}\b/g) ?? []).length >= 2, true)
  assert.match(runtime, /sha256sum -c/)
  // Without it a build without BuildKit has no TARGETARCH, and fails.
  assert.match(runtime, /dpkg --print-architecture/)
})

test('yt-dlp is not added to the client stage', () => {
  assert.doesNotMatch(clientStage, /yt-dlp/)
})

// ffmpeg pulls the frames extract reads (lib/frames.ts). Its recommends pull an
// X stack into the image.
test("the runtime stage installs Debian's ffmpeg without recommends", () => {
  assert.match(runtime, /apt-get install -y --no-install-recommends ffmpeg\b/)
  assert.doesNotMatch(clientStage, /ffmpeg/)
})

// Debian fixed CVE-2026-8461, where a crafted video corrupts ffmpeg's memory, in
// trixie and not in bookworm. Kothai runs ffmpeg on videos strangers posted.
test('the runtime stage is built on trixie, whose ffmpeg is fixed', () => {
  assert.match(dockerfile, /^FROM node:\$\{NODE_VERSION\}-trixie-slim AS runtime$/m)
})

// Node reaps no orphans, and yt-dlp's one-file loader leaves its child behind
// when it is killed (apps/server/lib/ytdlp.ts). `init: true` in the compose files
// did it there alone: Railway cannot set it, and the installer did not.
test('the image starts under an init that reaps orphans', () => {
  assert.match(runtime, /^ENTRYPOINT \["tini", "--", "node", "docker\/entrypoint\.ts"\]$/m)
  assert.match(runtime, /apt-get install [^&]*\btini\b/)
})
