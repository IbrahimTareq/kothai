// The schedule under "Automatic backups" in Settings, mounted for real: it says
// when the next ones are made, and offers nothing while they are off.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import type { Backups } from '@kothai/api'

// Node strips types but not JSX and wants extensions (see gist.test.ts).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/web/'))
      for (const ext of ['.tsx', '.ts']) {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, {
  window: globalThis,
  document,
  location: { hash: '', pathname: '/settings/backups', origin: 'https://kothai.example.com' },
  IS_REACT_ACT_ENVIRONMENT: true,
})
const here = Intl.DateTimeFormat().resolvedOptions().timeZone
let backups: Backups
globalThis.fetch = (async () => new Response(JSON.stringify(backups))) as typeof globalThis.fetch

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { BackupsRow } = await import('../../apps/web/components/settings/BackupsRow.tsx')

async function drawn(over: Partial<Backups>) {
  backups = {
    enabled: true,
    every: 'day',
    weekday: 1,
    time: { hour: 3, zone: here },
    keep: 5,
    files: [],
    failure: null,
    ...over,
  }
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  await act(async () => root.render(createElement(BackupsRow)))
  const seen = {
    says: document.querySelector('.settings-fold .settings-row-desc')?.textContent,
    rows: [...document.querySelectorAll('.settings-fold .settings-row .settings-row-title')].map(
      t => t.firstChild?.textContent,
    ),
  }
  await act(async () => root.unmount())
  return seen
}

test('the schedule says when a backup is made and how many are kept', async () => {
  assert.match((await drawn({})).says ?? '', /^Every day, soon after 0?3:00\D*\. The newest 5 are kept\.$/)
  assert.match((await drawn({ every: 'week' })).says ?? '', /^Every Monday, /)
  assert.match((await drawn({ every: 'month', keep: 1 })).says ?? '', /^On the 1st .* Only the newest is kept\.$/)
})

// Until someone picks a time it is 3:00 in UTC, which is not 3:00 to most.
test('a time from another zone names the zone', async () => {
  const says = (await drawn({ time: { hour: 3, zone: 'America/New_York' } })).says ?? ''
  assert.equal(says.includes('America/New York'), here !== 'America/New_York')
})

test('the day is asked only of a weekly backup, and nothing is while they are off', async () => {
  assert.deepEqual((await drawn({})).rows, ['How often', 'Time', 'Backups to keep'])
  assert.deepEqual((await drawn({ every: 'week' })).rows, ['How often', 'Day', 'Time', 'Backups to keep'])
  assert.deepEqual((await drawn({ enabled: false })).rows, [])
})
