// The sign-in and setup pages carry their own styles, so nothing but this keeps
// them in step with the app: they had drifted to another radius, weight, red and
// tracked-caps labels by the time the app was redesigned (2026-12-22).
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { loadThemes, resolve } from '../../scripts/token-colors.ts'
import { signInPage } from '../../apps/server/accounts/pages.ts'

const tokens = loadThemes(fileURLToPath(new URL('../../apps/web/styles/foundation/tokens.css', import.meta.url)))
const html = signInPage('sign-in')
const declared = (block: RegExp) =>
  Object.fromEntries([...html.match(block)![1].matchAll(/(--[a-z0-9-]+):([^;}]+)/g)].map(m => [m[1], m[2]]))

test("the sign-in page's colours are the app's, in both themes", () => {
  const dark = declared(/:root\{([^}]*)\}/)
  const light = { ...dark, ...declared(/:root\[data-theme="light"\]\{([^}]*)\}/) }
  assert.ok(Object.keys(dark).length >= 6)
  for (const name of Object.keys(dark)) {
    assert.deepEqual(resolve(name, dark), resolve(name, tokens.dark), `${name} in dark`)
    assert.deepEqual(resolve(name, light), resolve(name, tokens.light), `${name} in light`)
  }
})

// The app is dark until someone picks light, whatever the system says. The page
// followed the system instead, so signing in could flip the whole screen.
test('the sign-in page opens in the theme the app will open in', () => {
  assert.match(html, /localStorage\.getItem\('kothai-theme'\)/)
  assert.doesNotMatch(html, /prefers-color-scheme/)
})
