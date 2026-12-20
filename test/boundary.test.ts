// The linter keeps the browser's code and the server's apart. Its rule for the
// server still named client/, the folder's old name, for months after the move
// to apps/web, and passed everything.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

interface Override {
  includes: string[]
  linter: {
    rules: { style: { noRestrictedImports: { options: { patterns: { group: string[] }[] } } } }
  }
}

test('neither app may import from the other, by the folders they are in now', () => {
  const root = path.join(import.meta.dirname, '..')
  const { overrides }: { overrides: Override[] } = JSON.parse(readFileSync(path.join(root, 'biome.json'), 'utf8'))
  const barred = (app: string) =>
    overrides
      .find(o => o.includes.includes(`${app}/**`))
      ?.linter.rules.style.noRestrictedImports.options.patterns.flatMap(p => p.group)
      .some(g => path.matchesGlob(app === 'apps/web' ? 'x/server/types.ts' : 'x/web/types.ts', g))
  assert.equal(barred('apps/web'), true)
  assert.equal(barred('apps/server'), true)
})
