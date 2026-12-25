// The open item view hears when a job on its item finishes, from whichever list
// is live (apps/web/app/useExpandedSync.ts).
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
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
const { useExpandedSync } = await import('../../apps/web/app/useExpandedSync.ts')
type Source = Parameters<typeof useExpandedSync>[2]

// A board not on screen stops polling, so its similar copy can still say pending
// after the open space has heard the job finish.
test('a finished job in the open space clears the spinner, whatever a stale similar card says', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  const item = { id: 'a', type: 'note' as const, tags: [] as string[], ts: 1 }
  const board = { slots: [], similar: [{ ...item, pending: true }] } as unknown as Source
  const space = { current: { slots: [{ ...item, tags: ['done'] }] } as unknown as Source }
  const told: unknown[] = []
  const Probe = () => {
    useExpandedSync(
      { ...item, pending: true },
      v => told.push(v),
      board,
      space,
      'space:s',
      () => {},
    )
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  assert.deepEqual(told, [{ ...item, tags: ['done'] }])
  await act(async () => root.unmount())
  mock.timers.reset()
})
