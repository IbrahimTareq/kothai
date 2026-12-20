import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// The STASH_ → KOTHAI_ env rename (e55fe82) missed a line of Settings copy,
// which went on telling users that STASH_AI_BASE_URL overrides their endpoint
// long after the server stopped reading it. Nothing else would ever notice.
const root = new URL('..', import.meta.url).pathname
const dirs = ['apps/web', 'apps/server', 'docs', 'docker', 'site/public']
const top = ['README.md', 'Dockerfile', 'docker-compose.yml', 'docker-compose.tailscale.yml']

test('no source or doc names a STASH_ env var', () => {
  const files = [
    ...top,
    ...dirs.flatMap(d =>
      readdirSync(join(root, d), { recursive: true, encoding: 'utf8' })
        .map(f => join(d, f))
        .filter(f => !f.includes('superpowers') && statSync(join(root, f)).isFile()),
    ),
  ]
  const hits = files.filter(f => /STASH_[A-Z]/.test(readFileSync(join(root, f), 'utf8')))
  assert.deepEqual(hits, [])
})

// One thing had two names for a year: a "note" was both a saved item and what
// the person wrote about it, and in the web app `note` was the page's own text.
// The code that reads libraries from before 2.0 keeps the names those used.
test('a saved item is an item, and a note is what the person wrote', () => {
  const old = /\b(ServerNote|mindNote|siteDesc|toCollection|NoteType|CollectionPatch)\b/
  const reader = /^apps\/server\/core\/db\/(old-|move)/
  const code = ['apps/web', 'apps/server', 'packages'].flatMap(d =>
    readdirSync(join(root, d), { recursive: true, encoding: 'utf8' })
      .map(f => join(d, f))
      .filter(f => /\.tsx?$/.test(f) && !f.includes('node_modules') && !reader.test(f)),
  )
  assert.ok(code.length > 150, 'looking in the right place')
  assert.deepEqual(
    code.filter(f => old.test(readFileSync(join(root, f), 'utf8'))),
    [],
  )
})
