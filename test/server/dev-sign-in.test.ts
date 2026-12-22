// `pnpm dev` signed out: the app on Vite's port reloads on a 401 to reach the
// sign-in page (apps/web/data/api.ts), and only the Node server has that page.
// Vite answered with the app again, so it reloaded forever on a black screen.
import test from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer as createVite } from 'vite'
import type { ProxyOptions } from 'vite'
import config from '../../vite.config.ts'
import { initProvider } from '../../apps/server/ai/index.ts'
import { createServer } from '../../apps/server/router.ts'
import { signedIn } from '../helpers/call.ts'
import { listenOnLoopback } from '../helpers/http.ts'
import { fresh } from '../helpers/library.ts'
import { provider } from '../helpers/providers.ts'

// Status says which models are on, as the server knows before it listens.
await initProvider({}, { load: () => provider() })

const PAGE = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }

// The dev setup as configured, but on free ports, so it runs beside a real one.
async function dev(t: TestContext, { nodeUp = true } = {}): Promise<string> {
  const node = createServer()
  const target = `http://127.0.0.1:${await listenOnLoopback(node)}`
  const stopNode = () => {
    node.closeAllConnections()
    node.close()
  }
  if (nodeUp) t.after(stopNode)
  else stopNode()

  const proxy: Record<string, ProxyOptions> = {}
  for (const [at, to] of Object.entries(config.server?.proxy ?? {}))
    proxy[at] = { ...(typeof to === 'string' ? {} : to), target }
  // Its own cache: the default one is shared with a dev server that is running.
  const cacheDir = mkdtempSync(path.join(tmpdir(), 'kothai-vite-'))
  const vite = await createVite({
    ...config,
    configFile: false,
    logLevel: 'silent',
    cacheDir,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null, proxy },
  })
  const front = http.createServer(vite.middlewares)
  t.after(async () => {
    front.closeAllConnections()
    front.close()
    await vite.close()
    rmSync(cacheDir, { recursive: true, force: true })
  })
  return `http://127.0.0.1:${await listenOnLoopback(front)}`
}

const isApp = (html: string) => html.includes('/@vite/client')

test('signed out, a page on the dev port is the sign-in page', async t => {
  fresh()
  const html = await (await fetch(`${await dev(t)}/`, { headers: PAGE })).text()
  assert.ok(!isApp(html), 'the app came back, which reloads on its first 401')
  assert.match(html, /<form id="f">/)
})

test('signed in, a page on the dev port is the app, with the renewed cookie', async t => {
  fresh()
  const res = await fetch(`${await dev(t)}/`, { headers: { ...PAGE, ...signedIn() } })
  assert.ok(isApp(await res.text()))
  // The server renews a session at most hourly, so a renewal dropped here is lost.
  assert.match(res.headers.get('set-cookie') ?? '', /Max-Age=/)
})

// Vite is ready before the Node server is.
test('the app still loads while the Node server is starting', async t => {
  fresh()
  const res = await fetch(`${await dev(t, { nodeUp: false })}/`, { headers: PAGE })
  assert.ok(isApp(await res.text()))
})
