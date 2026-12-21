// Every handler acts for whoever signed in, never for "the first user in the
// database". Two users here; the session is the second's.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { startSession } from '../../../apps/server/accounts/index.ts'
import { addItem } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { COOKIE_NAME } from '../../../apps/server/lib/auth.ts'
import { call } from '../../helpers/call.ts'
import { records } from '../../helpers/http.ts'
import * as lib from '../../helpers/library.ts'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { provider } from '../../helpers/providers.ts'

// A save asks which models are on, so the provider is set up first, as the
// server does before it listens. None is on.
await initProvider({}, { load: () => provider() })

test('a second user sees only their own items, spaces and backup setting, and saves as themselves', async () => {
  lib.fresh()
  const first = lib.u
  db().prepare("INSERT INTO users (id, created_at) VALUES ('second', '2030-01-01')").run()
  addItem(first, { type: 'link', url: 'https://first.example/', title: 'First’s' })
  addItem('second', { type: 'link', url: 'https://second.example/', title: 'Second’s' })
  spaces.create(first, { name: 'First space' })
  settings.save(first, { backups: false })
  const as2 = { cookie: `${COOKIE_NAME}=${startSession('second')}` }

  const items = await call('GET', '/api/v1/items', undefined, as2)
  assert.deepEqual(
    records(items.body.items).map(i => i.title),
    ['Second’s'],
  )
  assert.deepEqual((await call('GET', '/api/v1/spaces', undefined, as2)).body.spaces, [])
  assert.equal((await call('GET', '/api/v1/chats', undefined, as2)).status, 200)
  assert.equal((await call('GET', '/api/v1/backups', undefined, as2)).body.enabled, true)
  const saved = await call('POST', '/api/v1/items', { url: 'https://saved.example/' }, as2)
  assert.equal(saved.status, 200)
  const owner = db().prepare("SELECT user_id FROM items WHERE url = 'https://saved.example/'").get()
  assert.equal(owner?.user_id, 'second')
})

// ownerId() is "the only user", right for work no request asked for (boot, the
// daily backup, Telegram). In a handler it is a bug that one user hides.
test('no handler asks for the only user', () => {
  const server = path.join(import.meta.dirname, '..', '..', '..', 'apps', 'server')
  const files = [...readdirSync(path.join(server, 'routes')).map(f => path.join('routes', f)), 'capture.ts']
  const askers = files.filter(f => /\bownerId\b/.test(readFileSync(path.join(server, f), 'utf8')))
  assert.deepEqual(askers, [])
})
