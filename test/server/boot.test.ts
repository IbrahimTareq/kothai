// The server as a process: started on a library 1.4 left, refused on one it
// cannot move, and killed in the middle of an import.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { record, records } from '../helpers/http.ts'
import { writeOldLibrary } from '../helpers/old-library.ts'

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'kothai-boot-'))
after(() => rmSync(ROOT, { recursive: true, force: true }))
const folder = () => mkdtempSync(path.join(ROOT, 'data-'))

// No setting may leak in from the shell: this install has no AI endpoint.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('KOTHAI_')))

function run(args: string[], extra: Record<string, string> = {}) {
  const child: ChildProcess = spawn(process.execPath, args, {
    env: { ...env, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  child.stdout?.on('data', c => (out += c))
  child.stderr?.on('data', c => (out += c))
  const gone = new Promise<number | null>(resolve => child.on('close', resolve)) // all it said has arrived
  const says = async (what: string) => {
    for (let i = 0; i < 1500 && child.exitCode === null; i++) {
      if (out.includes(what)) return
      await new Promise(r => setTimeout(r, 10))
    }
    assert.ok(out.includes(what), `never said "${what}":\n${out}`)
  }
  return { child, gone, says, text: () => out }
}
// The server picks its own port. Picking one here and closing it first let a
// test file running alongside take it in between: EADDRINUSE, now and then.
const serve = (dir: string, extra: Record<string, string> = {}) =>
  run(['apps/server/index.ts'], { KOTHAI_DATA_DIR: dir, PORT: '0', ...extra })

const AT = '2026-02-02T00:00:00.000Z'

// A key made in the server's own library, from this process: SQLite lets two
// connections share the file.
async function keyFor(dir: string): Promise<{ authorization: string }> {
  const { openLibrary, ownerId, db } = await import('../../apps/server/core/db/open.ts')
  const { createKey } = await import('../../apps/server/accounts/index.ts')
  openLibrary(path.join(dir, 'library.db'))
  try {
    return { authorization: `Bearer ${createKey(ownerId(), 'test', 'full').token}` }
  } finally {
    db().close()
  }
}

test('a library from 1.4 is moved at the first start, served, and not moved again at the next', async () => {
  const dir = folder()
  const { file } = writeOldLibrary(dir, {
    // Fetched already, so nothing here goes to the network.
    notes: ['Brown butter pasta', 'Sourdough starter'].map((title, i) => ({
      id: `n${i}`,
      title,
      url: `https://x.invalid/${i}`,
      metaFetched: true,
    })),
    chats: [{ id: 'c', title: 'C', createdAt: AT, updatedAt: AT, messages: [] }],
    settings: { embed_provider: 'local' },
  })
  const before = readFileSync(file)
  for (const start of ['first', 'second']) {
    const server = serve(dir)
    try {
      await server.says('running at')
      const base = `http://127.0.0.1:${/localhost:(\d+)/.exec(server.text())?.[1]}`
      const headers = await keyFor(dir)
      const get = async (p: string) => record(await (await fetch(base + p, { headers })).json())
      assert.equal(server.text().includes('moved 2 items, 0 spaces and 1 chats'), start === 'first')
      assert.deepEqual(
        records((await get('/api/v1/items')).items).map(n => n.title),
        ['Sourdough starter', 'Brown butter pasta'],
      )
      assert.equal(record((await get('/api/v1/items?q=butter+brown')).first).total, 1, 'and found by its words')
      // Its AI ran on the device, which is gone: it says so.
      assert.deepEqual((await get('/api/v1/status')).ai, { upgradeNeeded: true, keywordOnly: true })
    } finally {
      server.child.kill()
      await server.gone
    }
  }
  assert.deepEqual(readFileSync(file), before, 'the old database is as it was')
})

// As process 1 in a container a signal nobody handles is ignored, so every
// `docker stop` and `kothai restart` waited ten seconds and then killed it.
test('it ends by itself when asked to stop', async () => {
  const server = serve(folder())
  await server.says('running at')
  server.child.kill('SIGTERM')
  // Null when the signal ended it instead.
  assert.equal(await server.gone, 0)
})

// A full disk is the likely cause. Ending there would be a restart loop, and
// nobody could open Kothai to free some space.
test('a database that refuses writes does not stop the server from starting', async () => {
  const dir = folder()
  const { openLibrary, ownerId, db } = await import('../../apps/server/core/db/open.ts')
  const { addItem } = await import('../../apps/server/core/db/items.ts')
  const { claim, queue } = await import('../../apps/server/core/db/jobs.ts')
  openLibrary(path.join(dir, 'library.db'))
  const u = ownerId()
  const { id } = addItem(u, { type: 'link', url: 'https://x.invalid/1', title: 'Still here' })
  queue(u, id, 'index', { priority: 10, reason: 'import' })
  assert.ok(claim('ai', 0))
  for (const on of ['UPDATE ON jobs', 'DELETE ON jobs', 'INSERT ON jobs', 'UPDATE ON items'])
    db().exec(`CREATE TRIGGER "full ${on}" BEFORE ${on} BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
  db().close()
  const server = serve(dir)
  try {
    await server.says('running at')
    await server.says('could not pick up what was running')
    const base = `http://127.0.0.1:${/localhost:(\d+)/.exec(server.text())?.[1]}`
    const headers = await keyFor(dir)
    const { items } = record(await (await fetch(`${base}/api/v1/items`, { headers })).json())
    assert.equal(records(items)[0].title, 'Still here')
  } finally {
    server.child.kill()
    await server.gone
  }
})

// The bot's token lived in data/telegram.json, outside the library. With the
// bot gone, the first start removes it, and later starts do without it.
test('start-up deletes data/telegram.json once and starts without it', async () => {
  const dir = folder()
  const file = path.join(dir, 'telegram.json')
  writeFileSync(file, JSON.stringify({ botToken: '123:abc', boundChatId: 42 }))
  for (const start of ['first', 'second']) {
    const server = serve(dir)
    try {
      await server.says('running at')
      assert.ok(!existsSync(file), `${start} start`)
      assert.doesNotMatch(server.text(), /could not/, `${start} start`)
    } finally {
      server.child.kill()
      await server.gone
    }
  }
})

test('a library that cannot be moved stops the start with the reason, and nothing else', async () => {
  const dir = folder()
  writeOldLibrary(dir, { notes: [{ id: 'a', url: 'https://x/1', mood: 'good' }] })
  const server = serve(dir)
  assert.equal(await server.gone, 1)
  assert.match(server.text(), /"mood"/)
  assert.doesNotMatch(server.text(), /\n\s+at /, 'no stack trace to bury it')
  assert.ok(!existsSync(path.join(dir, 'library.db')))
})

test('a library from before 1.4 is not hidden behind an empty one', async () => {
  const dir = folder()
  writeFileSync(path.join(dir, 'notes.json'), '[]')
  const server = serve(dir)
  assert.equal(await server.gone, 1)
  assert.match(server.text(), /Kothai 1\.4/)
})

test('a server killed in the middle of an import finishes it at the next start, repeating nothing that was done', async () => {
  const dir = folder()
  const file = path.join(dir, 'library.db')
  const log = path.join(dir, 'calls')
  writeFileSync(log, '')
  const COUNT = 60
  const worker = (count: number) =>
    run(['--experimental-test-module-mocks', 'test/helpers/worker.ts', file, log, String(count)])
  const look = () => {
    const d = new DatabaseSync(file, { readOnly: true })
    try {
      return {
        fetched: d
          .prepare('SELECT url FROM items WHERE fetched_at IS NOT NULL')
          .all()
          .map(r => String(r.url)),
        labelled: d
          .prepare('SELECT url FROM items WHERE labelled_at IS NOT NULL')
          .all()
          .map(r => String(r.url)),
        jobs: Number(d.prepare('SELECT count(*) AS n FROM jobs').get()?.n),
        indexed: Number(d.prepare('SELECT count(DISTINCT item_id) AS n FROM passages').get()?.n),
      }
    } finally {
      d.close()
    }
  }

  const first = worker(COUNT)
  await first.says('started')
  while (look().labelled.length < 10) await new Promise(r => setTimeout(r, 2))
  first.child.kill('SIGKILL')
  await first.gone
  const midway = look()
  assert.ok(midway.labelled.length < COUNT, 'killed before it was over')

  const second = worker(0)
  assert.equal(await second.gone, 0, second.text())
  const done = look()
  assert.deepEqual([done.fetched.length, done.labelled.length, done.indexed, done.jobs], [COUNT, COUNT, COUNT, 0])
  const calls = readFileSync(log, 'utf8').trim().split('\n')
  const times = (call: string) => calls.filter(c => c === call).length
  for (const url of midway.fetched) assert.equal(times(`fetch ${url}`), 1, `${url} was fetched again`)
  for (const url of midway.labelled) assert.equal(times(`label ${url}`), 1, `${url} was labelled again`)
  // Only what was in hand at that moment, four at a time, was asked for twice.
  assert.ok(calls.length - 2 * COUNT <= 8, `${calls.length - 2 * COUNT} calls repeated`)
})

// The way into an install nobody has claimed, and nothing once somebody has. A
// link to set a new password is printed only when asked for.
test('the setup link is in the log while unclaimed, and a reset link only on request', async () => {
  const dir = folder()
  const log = async (extra: Record<string, string> = {}) => {
    const server = serve(dir, extra)
    try {
      await server.says('running at')
    } finally {
      server.child.kill()
      await server.gone
    }
    // Read once it has stopped: the link comes after "running at", and 50 ms was
    // not always enough for it on CI.
    return server.text()
  }
  const setup = /\/#setup=(\S+)/
  const made = setup.exec(await log())?.[1]
  assert.match(made ?? '', /^[a-z2-9]{12}$/)
  assert.notEqual(setup.exec(await log())?.[1], made, 'a new one each start, stored nowhere')
  assert.equal(setup.exec(await log({ KOTHAI_SETUP_CODE: 'from the installer' }))?.[1], 'from%20the%20installer')
  // The old password is the code then. It is a password, so it stays out of the log.
  const upgrading = await log({ KOTHAI_PASSWORD: 'old pw', KOTHAI_RESET_PASSWORD: '1' })
  assert.doesNotMatch(upgrading, /#setup=|old pw|\/reset#/)
  assert.match(upgrading, /KOTHAI_PASSWORD/)

  const { openLibrary, ownerId, db } = await import('../../apps/server/core/db/open.ts')
  const { setPassword } = await import('../../apps/server/core/db/accounts.ts')
  openLibrary(path.join(dir, 'library.db'))
  setPassword(ownerId(), 'scrypt$x', 'me@example.com')
  db().close()
  assert.doesNotMatch(await log({ KOTHAI_SETUP_CODE: 'c' }), /#setup=|\/reset#/)
  assert.match(await log({ KOTHAI_RESET_PASSWORD: '1' }), /\/reset#[\w-]{43}/)
})

// On Railway the link in the log was to localhost, which nobody there can open:
// the code had to be copied out of it, and the address found by hand.
for (const [host, variable, domain] of [
  ['Railway', 'RAILWAY_PUBLIC_DOMAIN', 'kothai.up.railway.app'],
  ['Render', 'RENDER_EXTERNAL_HOSTNAME', 'kothai.onrender.com'],
] as const) {
  test(`on ${host}, the link in the log is the one to click`, async () => {
    const server = serve(folder(), { [variable]: domain, KOTHAI_SETUP_CODE: 'c' })
    await server.says('Setup code: c')
    server.child.kill()
    await server.gone
    assert.ok(server.text().split('\n').includes(`  https://${domain}/#setup=c`), server.text())
    assert.doesNotMatch(server.text(), /localhost|your own address/)
  })
}
