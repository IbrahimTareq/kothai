// `cli.ts reset-password`, run as a person would, beside the library file.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setPasswordWithLink } from '../../apps/server/accounts/index.ts'
import { setPassword } from '../../apps/server/core/db/accounts.ts'
import { db, openLibrary, ownerId } from '../../apps/server/core/db/open.ts'

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'kothai-cli-'))
after(() => rmSync(ROOT, { recursive: true, force: true }))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('KOTHAI_')))
const cli = (dir: string, ...args: string[]) =>
  spawnSync(process.execPath, ['apps/server/cli.ts', ...args], {
    env: { ...env, KOTHAI_DATA_DIR: dir },
    encoding: 'utf8',
  })

test('with no library yet it says to start Kothai first, and makes none', () => {
  const dir = mkdtempSync(path.join(ROOT, 'empty-'))
  const r = cli(dir, 'reset-password')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Start Kothai once first/)
  assert.equal(existsSync(path.join(dir, 'library.db')), false)
})

test('an unknown command is refused with the usage', () => {
  const r = cli(mkdtempSync(path.join(ROOT, 'x-')), 'nope')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /reset-password/)
})

test('it prints a link that sets the password', async () => {
  const dir = mkdtempSync(path.join(ROOT, 'lib-'))
  openLibrary(path.join(dir, 'library.db'))
  setPassword(ownerId(), 'scrypt$x', 'me@example.com')
  const r = cli(dir, 'reset-password')
  assert.equal(r.status, 0, r.stderr)
  const token = /\/reset#([\w-]+)/.exec(r.stdout)?.[1]
  assert.ok(token, r.stdout)
  assert.deepEqual(await setPasswordWithLink(token, 'a long password'), { userId: ownerId() })
  db().close()
})

// A member who forgot theirs had no way back in but to be removed and invited
// again, which deletes their chats.
test("with an email it prints that person's link, and with a stranger's none", async () => {
  const dir = mkdtempSync(path.join(ROOT, 'member-'))
  openLibrary(path.join(dir, 'library.db'))
  setPassword(ownerId(), 'scrypt$x', 'me@example.com')
  db()
    .prepare("INSERT INTO users (id, email, password_hash, created_at, library) VALUES ('anna', ?, 'x', '2027', ?)")
    .run('anna@example.com', ownerId())
  const r = cli(dir, 'reset-password', ' Anna@example.com')
  assert.equal(r.status, 0, r.stderr)
  const token = /\/reset#([\w-]+)/.exec(r.stdout)?.[1]
  assert.ok(token, r.stdout)
  assert.deepEqual(await setPasswordWithLink(token, 'a long password'), { userId: 'anna' })
  const nobody = cli(dir, 'reset-password', 'x@example.com')
  assert.deepEqual([nobody.status, nobody.stdout], [1, ''])
  db().close()
})

test('with no account yet there is nothing to reset, and it says where setup is', () => {
  const dir = mkdtempSync(path.join(ROOT, 'new-'))
  openLibrary(path.join(dir, 'library.db'))
  ownerId()
  db().close()
  const r = cli(dir, 'reset-password')
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /no account yet.*log/is)
})
