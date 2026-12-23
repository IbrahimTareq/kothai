// An error was read out, but nothing said which field it was about, and going
// back to the field did not repeat it (Hallmark audit, 2026-12-24).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { signInPage } from '../../apps/server/accounts/pages.ts'

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

for (const [file, id] of [
  ['components/Capture.tsx', "'cap-error'"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the source as written
  ['components/settings/KeyField.tsx', '`${id}-error`'],
  ['views/FirstRun.tsx', "'first-run-error'"],
])
  test(`the field in ${file} names its error`, () => {
    const code = src(file)
    assert.match(code, /aria-invalid=\{!!err(or)?\}/)
    assert.ok(new RegExp(`aria-describedby=\\{err(or)? \\? ${id.replace(/[$`{}]/g, '\\$&')} : undefined\\}`).test(code))
    assert.ok(code.includes(id.startsWith("'") ? `id="${id.slice(1, -1)}"` : `id={${id}}`))
  })

test("the server's own forms do too", () => {
  for (const door of ['sign-in', 'setup', 'upgrade', 'reset'] as const) {
    const inputs = signInPage(door).match(/<input [^>]*>/g) ?? []
    assert.ok(inputs.length > 0 && inputs.every(i => i.includes('aria-describedby="err"')), door)
  }
})
