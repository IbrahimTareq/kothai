// A tip on a menu's trigger: it must let the menu's own props through, and must
// not come up when a closing menu hands focus back after a mouse click.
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

const { window, document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
// Radix announces an open tip with one, and linkedom cannot dispatch Node's own.
globalThis.CustomEvent = window.CustomEvent
// What placing an open tip asks of a page, and linkedom has none of.
Object.assign(globalThis, {
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  addEventListener: () => {},
  removeEventListener: () => {},
  getComputedStyle: () => ({}),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { Tooltip } = await import('../../apps/web/ui/Tooltip.tsx')

// Focuses the trigger after a key press or a click, and says whether the button
// is now described by a tip.
async function tipOnFocus(after: 'keydown' | 'pointerdown'): Promise<boolean> {
  const root = createRoot(document.getElementById('root') as unknown as Element)
  const children = createElement('button', { type: 'button', 'aria-label': 'More' })
  await act(async () => root.render(createElement(Tooltip, { label: 'More', 'aria-haspopup': 'menu', children })))
  const button = document.querySelector('button') as unknown as Element
  assert.equal(button.getAttribute('aria-haspopup'), 'menu', "the menu's own props reach the button")
  document.dispatchEvent(new window.Event(after))
  await act(async () => {
    button.dispatchEvent(new window.Event('focusin', { bubbles: true }) as unknown as Event)
  })
  const shown = button.hasAttribute('aria-describedby')
  await act(async () => root.unmount())
  return shown
}

// A finger has no hover, and Radix closes a tip on any press of its trigger, so
// what an ⓘ explains could not be read on a phone.
test('a tip that only explains opens on a press', async () => {
  for (const press of [true, undefined]) {
    const root = createRoot(document.getElementById('root') as unknown as Element)
    const children = createElement('button', { type: 'button', 'aria-label': 'About usage' })
    await act(async () =>
      root.render(createElement(Tooltip, { label: 'Usage', detail: 'What it cost.', press, children })),
    )
    const button = document.querySelector('button') as unknown as Element
    for (const type of ['pointerdown', 'click'])
      await act(async () => {
        button.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }) as unknown as Event)
      })
    assert.equal(button.hasAttribute('aria-describedby'), press === true)
    await act(async () => root.unmount())
  }
})

test('a tip on a menu trigger shows on keyboard focus', async () => {
  assert.equal(await tipOnFocus('keydown'), true)
})

test('a menu closed with the mouse does not leave its tip up', async () => {
  assert.equal(await tipOnFocus('pointerdown'), false)
})
