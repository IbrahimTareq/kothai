// Unit tests for apps/server/config.ts — pure resolution of paths + port from env.
// resolveConfig is exported precisely so precedence can be tested without
// mutating process.env or re-importing the module.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../../apps/server/config.ts'

const ROOT = '/srv/kothai'

test('defaults: every path sits under the repo root, port is 5173', () => {
  const c = resolveConfig({}, ROOT)
  assert.equal(c.PORT, 5173)
  assert.equal(c.DATA_DIR, path.join(ROOT, 'data'))
})

test('UPLOAD_DIR is always derived from DATA_DIR, never set directly', () => {
  const c = resolveConfig({}, ROOT)
  assert.equal(c.UPLOAD_DIR, path.join(ROOT, 'data', 'uploads'))

  const moved = resolveConfig({ KOTHAI_DATA_DIR: '/mnt/notes' }, ROOT)
  assert.equal(moved.UPLOAD_DIR, '/mnt/notes/uploads')
})

test('PORT: env wins, non-numeric falls back to the default', () => {
  assert.equal(resolveConfig({ PORT: '8080' }, ROOT).PORT, 8080)
  assert.equal(resolveConfig({ PORT: 'nonsense' }, ROOT).PORT, 5173)
  assert.equal(resolveConfig({ PORT: '' }, ROOT).PORT, 5173)
  assert.equal(resolveConfig({ PORT: '0' }, ROOT).PORT, 0)
})

test('KOTHAI_HOME derives the paths from one root (single-volume hosts)', () => {
  const c = resolveConfig({ KOTHAI_HOME: '/data' }, ROOT)
  assert.equal(c.DATA_DIR, '/data/data')
  assert.equal(c.UPLOAD_DIR, '/data/data/uploads')
})

test('a specific var beats KOTHAI_HOME', () => {
  assert.equal(resolveConfig({ KOTHAI_HOME: '/data', KOTHAI_DATA_DIR: '/big/notes' }, ROOT).DATA_DIR, '/big/notes')
})

test('relative env values resolve against the root; absolute ones are kept', () => {
  assert.equal(resolveConfig({ KOTHAI_DATA_DIR: 'notes' }, ROOT).DATA_DIR, path.join(ROOT, 'notes'))
  assert.equal(resolveConfig({ KOTHAI_DATA_DIR: '/mnt/w' }, ROOT).DATA_DIR, '/mnt/w')
})

test('empty-string vars are ignored rather than resolving to the root', () => {
  const c = resolveConfig({ KOTHAI_DATA_DIR: '', KOTHAI_HOME: '' }, ROOT)
  assert.equal(c.DATA_DIR, path.join(ROOT, 'data'))
})

// railway.toml kept Railway libraries in data/data, and Railway stopped reading
// that file on 2027-01-01: started without it, Kothai made a new, empty library
// beside the real one.
test('a library one level down, where Railway installs kept it, is opened and not hidden by a new one', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'kothai-config-'))
  t.after(() => rmSync(root, { recursive: true }))
  const data = path.join(root, 'data')
  const nested = path.join(data, 'data')
  mkdirSync(nested, { recursive: true })
  assert.equal(resolveConfig({}, root).DATA_DIR, data, 'an empty folder is no library')

  for (const name of ['library.db', 'kothai.db']) {
    writeFileSync(path.join(nested, name), '')
    assert.equal(resolveConfig({}, root).DATA_DIR, nested, name)
    assert.equal(resolveConfig({}, root).UPLOAD_DIR, path.join(nested, 'uploads'))
    rmSync(path.join(nested, name))
  }

  writeFileSync(path.join(nested, 'library.db'), '')
  assert.equal(resolveConfig({ KOTHAI_DATA_DIR: '/mnt/w' }, root).DATA_DIR, '/mnt/w', 'a set path still wins')
  assert.equal(resolveConfig({ KOTHAI_HOME: '/mnt' }, root).DATA_DIR, '/mnt/data', 'and so does KOTHAI_HOME')
  writeFileSync(path.join(data, 'library.db'), '')
  assert.equal(resolveConfig({}, root).DATA_DIR, data, 'a library in the usual place is never passed over')
})

test('ALLOW_PRIVATE_FETCH is off unless explicitly opted into', () => {
  assert.equal(resolveConfig({}, '/app').ALLOW_PRIVATE_FETCH, false)
  assert.equal(resolveConfig({ KOTHAI_ALLOW_PRIVATE_FETCH: '1' }, '/app').ALLOW_PRIVATE_FETCH, true)
  assert.equal(resolveConfig({ KOTHAI_ALLOW_PRIVATE_FETCH: 'true' }, '/app').ALLOW_PRIVATE_FETCH, true)
  // Anything else is off: a stray value must not silently disable the SSRF
  // guard, and "0"/"false" are what someone writes when they mean off.
  assert.equal(resolveConfig({ KOTHAI_ALLOW_PRIVATE_FETCH: '0' }, '/app').ALLOW_PRIVATE_FETCH, false)
  assert.equal(resolveConfig({ KOTHAI_ALLOW_PRIVATE_FETCH: 'false' }, '/app').ALLOW_PRIVATE_FETCH, false)
  assert.equal(resolveConfig({ KOTHAI_ALLOW_PRIVATE_FETCH: '' }, '/app').ALLOW_PRIVATE_FETCH, false)
})

test('KOTHAI_PASSWORD is kept only as the old password an account may be claimed with', () => {
  assert.equal(resolveConfig({}, '/app').LEGACY_PASSWORD, null)
  assert.equal(resolveConfig({ KOTHAI_PASSWORD: '' }, '/app').LEGACY_PASSWORD, null)
  assert.equal(resolveConfig({ KOTHAI_PASSWORD: 'hunter2' }, '/app').LEGACY_PASSWORD, 'hunter2')
})

test('KOTHAI_RESET_PASSWORD asks for a reset link only when it says yes', () => {
  assert.equal(resolveConfig({}, '/app').RESET_PASSWORD, false)
  assert.equal(resolveConfig({ KOTHAI_RESET_PASSWORD: '0' }, '/app').RESET_PASSWORD, false)
  assert.equal(resolveConfig({ KOTHAI_RESET_PASSWORD: '1' }, '/app').RESET_PASSWORD, true)
  assert.equal(resolveConfig({ KOTHAI_RESET_PASSWORD: 'TRUE' }, '/app').RESET_PASSWORD, true)
})

// The inference endpoint (base URL and key per role) is no longer part of
// this frozen resolution — it is resolved on demand so it can change at
// runtime. Its precedence rules are covered in test/server/config-ai.test.ts.

// The server sits two levels down (apps/server/). One level short, every install
// would open an empty library in apps/data instead of its own.
test('with nothing set, the data directory is the one at the repo root', () => {
  const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  assert.equal(resolveConfig({}).DATA_DIR, path.join(repo, 'data'))
})
