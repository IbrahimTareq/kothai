// The async clipboard is undefined on a plain-http origin, which is how most
// self-hosted installs are reached over the LAN. util/clipboard.ts falls back
// to the selection copy for that; "Copy link" in the item view called
// navigator.clipboard itself and did nothing there, silently. Found by the
// first technical audit (2026-10-11).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const CLIENT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'web')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  )
}

test('only util/clipboard.ts touches navigator.clipboard', () => {
  const direct = sources(CLIENT)
    .filter(f => !f.endsWith(join('util', 'clipboard.ts')))
    .filter(f => /navigator\.clipboard/.test(readFileSync(f, 'utf8')))
    .map(f => f.slice(CLIENT.length + 1))
  assert.deepEqual(direct, [])
})

// The item view and its menus hold focus, so the fallback's hidden box lost it
// the moment it was selected: execCommand reported a copy, the button said
// "Copied", and the clipboard never got the link (found 2026-12-23).
test('the fallback copies the text even when an open dialog takes the focus back', async () => {
  const page = new EventTarget()
  let clipboard = ''
  const execCommand = () => {
    const data = { setData: (_: string, text: string) => (clipboard = text) }
    const e = Object.assign(new Event('copy', { cancelable: true }), { clipboardData: data })
    page.dispatchEvent(e) // unhandled, a copy takes the selection, and the dialog has none
    return true
  }
  const box = { style: {}, setAttribute() {}, select() {}, remove() {} }
  Object.assign(page, { execCommand, createElement: () => box, body: { appendChild() {}, removeChild() {} } })
  Object.assign(globalThis, { document: page })
  const { writeClipboard } = await import('../../apps/web/util/clipboard.ts')
  assert.equal(await writeClipboard('https://example.com/a'), true)
  assert.equal(clipboard, 'https://example.com/a')
})
