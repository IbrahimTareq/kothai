// The banner for a daily backup that failed. The container log was the only
// other place a failure showed, and nobody reads that daily. The poll is mounted
// for real against a stand-in server; the banner itself is JSX, which Node
// cannot run, so its wiring is read from the source.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { parseHTML } from 'linkedom'

// The app's imports leave the extension to Vite.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (e) {
      if (!specifier.startsWith('.')) throw e
      return next(`${specifier}.ts`, context)
    }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useStatusPoll } = await import('../../apps/web/data/useStatusPoll.ts')

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

const ready = { state: 'ready', message: '' }
let backupFailure: { at: string; error: string } | null = {
  at: '2026-12-23T03:00:00.000Z',
  error: 'Not enough disk space.',
}
globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({
      roles: { llm: ready, embed: ready, vision: ready },
      aggregate: { state: 'ready', progress: 1, message: '' },
      configured: true,
      account: { email: 'me@example.com', owner: true },
      count: 0,
      ai: { upgradeNeeded: false, keywordOnly: false },
      backupFailure,
    }),
  )) as typeof globalThis.fetch

test('the banner shows while backupFailure is set', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let poll: ReturnType<typeof useStatusPoll> | undefined
  const Probe = () => {
    poll = useStatusPoll()
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  assert.deepEqual(poll?.backupFailure, backupFailure)

  // The next backup succeeded: the banner goes by itself.
  backupFailure = null
  await act(async () => mock.timers.tick(4000))
  assert.equal(poll?.backupFailure, null)
  await act(async () => root.unmount())
  mock.timers.reset()

  const app = src('app/App.tsx')
  assert.match(app, /<BackupBanner failure=\{backupFailure\} onOpen=\{\(\) => navigate\('settings:backups'\)\} \/>/)
  const file = src('components/UpgradeBanner.tsx')
  const banner = file.slice(file.indexOf('export function BackupBanner'))
  assert.match(banner, /if \(!failure\) return null/)
  assert.match(banner, /className="upgrade-banner"/)
  assert.match(banner.replace(/\s+/g, ' '), /Kothai couldn’t make today’s backup\. \{failure\.error\}/)
  assert.match(banner, /href="\/settings\/backups"/)
  // Not dismissible: it stays until a backup succeeds.
  assert.doesNotMatch(banner, /Dismiss|localStorage/)
})
