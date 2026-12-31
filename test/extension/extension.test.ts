// The browser extension against the real server: what it may do, and what it
// says when a save did not get through.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-extension-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
delete process.env.KOTHAI_PASSWORD

// The browser, as far as the extension asks anything of it.
const held = new Map<string, unknown>()
const allowed = new Set<string>()
let allow = true
Object.assign(globalThis, {
  chrome: {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: held.get(key) }),
        set: async (values: object) => {
          for (const [k, v] of Object.entries(values)) held.set(k, v)
        },
        remove: async (key: string) => void held.delete(key),
      },
    },
    permissions: {
      request: async ({ origins }: { origins: string[] }) => {
        if (allow) for (const o of origins) allowed.add(o)
        return allow
      },
      contains: async ({ origins }: { origins: string[] }) => origins.every(o => allowed.has(o)),
      remove: async ({ origins }: { origins: string[] }) => origins.every(o => allowed.delete(o)),
    },
  },
})

const { connect, connection, disconnect } = await import('../../apps/extension/connection.ts')
const { canSave, save, told, visit } = await import('../../apps/extension/save.ts')
const { createServer } = await import('../../apps/server/router.ts')
const { endSession, keys } = await import('../../apps/server/core/db/accounts.ts')
const { db, ownerId } = await import('../../apps/server/core/db/open.ts')
const { initProvider } = await import('../../apps/server/ai/index.ts')
const { signedIn } = await import('../helpers/call.ts')
const { fresh } = await import('../helpers/library.ts')
const { listenOnLoopback } = await import('../helpers/http.ts')
const { provider } = await import('../helpers/providers.ts')
await initProvider({}, { load: () => provider() })

import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const server = createServer()
const origin = `http://127.0.0.1:${await listenOnLoopback(server)}`
const host = new URL(origin).host
const PAGE = 'https://example.com/a'

// The browser's own cookies go with a request only when it asks for them.
const realFetch = globalThis.fetch
let inKothai = true
let sent: string[] = []
let lose = false
globalThis.fetch = async (input, init) => {
  sent.push(`${init?.method} ${new URL(String(input)).pathname}`)
  const cookies = init?.credentials === 'include' && inKothai ? signedIn() : {}
  const res = await realFetch(input, { ...init, headers: { ...(init?.headers as object), ...cookies } })
  if (!lose) return res
  lose = false
  throw new TypeError('the answer was lost')
}

beforeEach(() => {
  fresh()
  held.clear()
  allowed.clear()
  ;[allow, inKothai, sent, lose] = [true, true, [], false]
})
after(() => {
  server.closeAllConnections()
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})

const cards = () =>
  db()
    .prepare('SELECT url, note FROM items')
    .all()
    .map(r => ({ ...r }))
const connected = async () => assert.deepEqual(await connect(origin, 'Chrome on macOS'), { problem: '' })

test('connecting makes a key that can only save, and asks for that one address', async () => {
  await connected()
  assert.deepEqual(
    keys(ownerId()).map(k => [k.name, k.scope]),
    [['Chrome on macOS', 'save']],
  )
  assert.deepEqual([...allowed], ['http://127.0.0.1/*'])
  assert.equal((await connection())?.origin, origin)
})

test('no permission: nothing is sent', async () => {
  allow = false
  assert.match((await connect(origin, 'k')).problem, /needs your permission/)
  assert.deepEqual([sent, held.size], [[], 0])
})

test('nobody signed in to Kothai: says so, and keeps nothing', async () => {
  inKothai = false
  const got = await connect(origin, 'k')
  assert.deepEqual([got.signIn, held.size], [true, 0])
  assert.match(got.problem, /^Sign in to Kothai/)
})

test('an address that is not Kothai, and one that does not answer', async t => {
  const other = http.createServer((_req, res) => res.end('<h1>Router</h1>'))
  const at = `http://127.0.0.1:${await listenOnLoopback(other)}`
  const stop = () => {
    other.closeAllConnections()
    other.close()
  }
  t.after(stop) // left open by a failed check, it would hold the suite for good
  assert.match((await connect(at, 'k')).problem, /isn’t a Kothai address/)
  stop()
  assert.match((await connect(at, 'k')).problem, /^Can’t reach/)
  assert.equal(held.size, 0)
})

test('a page and then its note: one card, holding the note', async () => {
  await connected()
  const here = visit(PAGE, save)
  assert.equal(told(await here.page(), host, 'page'), 'Saved')
  // Sent with the page's own client id, the note was answered 200 and dropped.
  assert.equal(told(await here.note('why I kept it'), host, 'note'), 'Note added')
  assert.deepEqual(cards(), [{ url: PAGE, note: 'why I kept it' }])
  assert.equal(told(await visit(PAGE, save).page(), host, 'page'), 'Already in Kothai')
})

test('the answer was lost: trying again says Saved, and makes no second card', async () => {
  await connected()
  const here = visit(PAGE, save)
  lose = true
  assert.equal(told(await here.page(), host, 'page'), `Can’t reach ${host}. Not saved.`)
  assert.equal(told(await here.page(), host, 'page'), 'Saved')
  assert.equal(cards().length, 1)
})

test('a key removed in Settings: not saved, and says so', async () => {
  await connected()
  endSession(ownerId(), keys(ownerId())[0].id, 'key')
  const got = await visit(PAGE, save).page()
  assert.deepEqual(got, { ok: false, why: 'disconnected' })
  assert.match(told(got, host, 'page'), /no longer connected.* Not saved\.$/)
  assert.deepEqual(cards(), [])
})

test('access taken away in the browser asks to connect, not to try again', async () => {
  await connected()
  allowed.clear()
  lose = true
  assert.deepEqual(await visit(PAGE, save).page(), { ok: false, why: 'disconnected' })
})

test('a refusal is passed on, and a lost note is called a note', () => {
  assert.equal(told({ ok: false, why: 'refused', message: 'Too big.' }, host, 'page'), 'Not saved. Too big.')
  assert.equal(told({ ok: false, why: 'unreachable' }, host, 'note'), `Can’t reach ${host}. Your note was not added.`)
})

test('disconnecting forgets the key and gives up the address', async () => {
  await connected()
  await disconnect()
  assert.deepEqual([held.size, allowed.size], [0, 0])
})

test('only web pages can be saved', () => {
  assert.deepEqual(
    ['https://a.com', 'http://192.168.1.2/x', 'chrome://settings', 'file:///a.pdf', undefined].map(canSave),
    [true, true, false, false, false],
  )
})

// The extension's promise in the store: it sees a page only when its icon is
// clicked, and reaches no address but the one it is given.
test('the manifest asks for no more than that', () => {
  const manifest = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../../apps/extension/public/manifest.json'), 'utf8'),
  )
  assert.deepEqual(manifest.permissions, ['activeTab', 'storage'])
  assert.deepEqual([manifest.host_permissions, manifest.content_scripts], [undefined, undefined])
})
