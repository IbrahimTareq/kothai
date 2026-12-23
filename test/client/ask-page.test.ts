// The Ask page's layout, from the design review of 2026-12-23.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

// At 1024px the Capture pill covered the composer's send button: the corner is
// clear of the centred column only from 1071px up.
test('Capture leaves the corner before the composer reaches it', () => {
  const css = src('styles/foundation/responsive.css')
  const at = css.match(/@media \(max-width:(\d+)px\)\{\s*\.fab\{top:var\(--topbar-h\);bottom:auto;right:auto/)
  assert.ok(at, 'no rule moves .fab out of the corner')
  assert.ok(Number(at[1]) >= 1071)
  const phone = css.slice(css.indexOf('@media (max-width:640px)'))
  assert.match(phone, /\.fab\{position:fixed;top:auto;/, 'the phone bar would inherit the rail position')
})

// It was the chat bubble the rail uses for the page itself.
test('both composers send with the same arrow', () => {
  for (const file of ['views/Core.tsx', 'components/Capture.tsx'])
    assert.match(src(file), /className="send-btn"[\s\S]{0,220}<Icon name="send"/, file)
})

// Radix hands focus back to a menu's trigger as it closes. That blurred the
// rename field in the tick it opened, and a blur commits.
test("a chat's rename opens once its menu has closed", () => {
  assert.match(src('ui/Menu.tsx'), /onCloseAutoFocus=\{onClosed/)
  assert.match(src('components/Chats.tsx'), /onClosed=\{\(\) => \{\s*setMode\(next\.current\)/)
})

// Stop was gated on the wait for the first word, so an answer being written
// could not be stopped and a second question could start beside it.
test('Stop stays until the last word of an answer', () => {
  assert.match(src('data/useChat.ts'), /const asking = thread\.some\(m => m\.pending \|\| m\.streaming\)/)
})
