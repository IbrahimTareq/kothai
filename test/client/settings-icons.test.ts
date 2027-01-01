// Every row on a Settings page has its icon, as the AI page's do, mounted for
// real. <Icon> draws nothing for a name it does not know, so a new import source
// with no mark would leave a hole in the column and no error.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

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
  location: { hash: '', pathname: '/settings', origin: 'https://kothai.example.com' },
  IS_REACT_ACT_ENVIRONMENT: true,
})

const at = '2026-12-30T03:00:00.000Z'
const daily = { name: 'kothai-backup-a.tar.gz', kind: 'daily', at, size: 1 }
const schedule = { every: 'week', weekday: 0, time: { hour: 3, zone: 'UTC' }, keep: 5 }
const backups = { enabled: true, ...schedule, files: [daily], failure: null as object | null }
const answers: Record<string, (() => unknown) | undefined> = {
  '/api/v1/backups': () => backups,
  '/api/v1/keys': () =>
    ['save', 'full', 'mcp'].map(scope => ({ id: scope, name: scope, scope, createdAt: at, lastUsedAt: null })),
  '/api/v1/members': () => ({
    members: [{ id: 'o', email: 'me@example.com', owner: true, joinedAt: at }],
    invites: [{ id: 'i', createdAt: at, expiresAt: at }],
  }),
  '/api/v1/trash': () => ({
    items: [
      { id: 't', type: 'note', title: 'A note', tags: [], slides: [], createdAt: at, deletedAt: at, daysLeft: 9 },
    ],
  }),
}
globalThis.fetch = (async (input: string) => {
  const answer = answers[new URL(input, 'http://h').pathname]
  return new Response(JSON.stringify(answer?.() ?? {}), { status: answer ? 200 : 500 })
}) as typeof globalThis.fetch

const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { SettingsView } = await import('../../apps/web/views/Settings.tsx')

async function open<T>(nav: string, look: () => T): Promise<T> {
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  const account = { email: 'me@example.com', owner: true }
  const props = { nav, navigate: () => {}, theme: 'dark', setTheme: () => {}, networkAddress: null, account } as const
  await act(async () => root.render(createElement(SettingsView, props)))
  const seen = look()
  await act(async () => root.unmount())
  return seen
}

for (const [nav, rows] of [
  ['settings', 9],
  ['settings:import', 6],
  ['settings:backups', 6],
  ['settings:trash', 2],
  ['settings:people', 3],
  ['settings:keys', 6],
] as const)
  test(`every row of ${nav} has an icon`, async () => {
    const drawn = await open(nav, () =>
      [...document.querySelectorAll('.settings-row')]
        // Rows inside a fold have none.
        .filter(row => !row.parentElement?.closest('.settings-fold'))
        .map(row => [
          row.querySelector('.settings-row-title')?.textContent,
          // An entry in the trash has its picture there, or its type's glyph.
          !!(row.querySelector('.settings-row-icon svg path') ?? row.parentElement?.querySelector('.trash-thumb svg')),
        ]),
    )
    assert.equal(drawn.length, rows)
    assert.deepEqual(
      drawn.filter(([, icon]) => !icon),
      [],
    )
  })

test('the dot is over a backup that worked, not one that failed or is off', async () => {
  const dot = () => open('settings:backups', () => !!document.querySelector('.settings-ok'))
  assert.equal(await dot(), true)
  backups.failure = { at, error: 'Disk full.' }
  assert.equal(await dot(), false)
  Object.assign(backups, { failure: null, enabled: false })
  assert.equal(await dot(), false)
})
