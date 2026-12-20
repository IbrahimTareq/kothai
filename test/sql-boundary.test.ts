// Only apps/server/core/db/ talks to the database. Everything else calls its
// functions, each of which takes the user first: a query written anywhere else
// is one nobody checks for whose rows it reads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const SERVER = path.join(import.meta.dirname, '..', 'apps', 'server')
const SQL = [
  /\bSELECT\b[^;]*\bFROM\b/,
  /\bINSERT (OR \w+ )?INTO\b/,
  /\bUPDATE \w+ SET\b/,
  /\bDELETE FROM\b/,
  /\b(CREATE|DROP|ALTER) (TABLE|INDEX|TRIGGER|VIEW)\b/,
  /\bPRAGMA \w/,
  /from 'node:sqlite'/,
]
// Comments may say what the database does.
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
const hasSql = (source: string) => SQL.some(re => re.test(code(source)))

test('no SQL outside core/db', () => {
  const outside = readdirSync(SERVER, { recursive: true, encoding: 'utf8' }).filter(
    f => f.endsWith('.ts') && !f.startsWith(path.join('core', 'db')),
  )
  assert.ok(outside.length > 50, 'looking in the right place')
  assert.deepEqual(
    outside.filter(f => hasSql(readFileSync(path.join(SERVER, f), 'utf8'))),
    [],
  )
})

test('the check sees a query, and not a comment about one', () => {
  for (const line of [
    "db.prepare('SELECT * FROM items').all()",
    'd.exec(`INSERT OR IGNORE INTO items (id)\n VALUES (1)`)',
    "run('UPDATE items SET title = ?')",
    "run('DELETE FROM items')",
    "d.exec('PRAGMA foreign_keys = OFF')",
    "import { DatabaseSync } from 'node:sqlite'",
  ])
    assert.equal(hasSql(line), true, line)
  assert.equal(hasSql('// a SELECT x FROM y would be slower here\nconst a = 1'), false)
  assert.equal(hasSql("const label = 'Select a space from the list'"), false)
})
