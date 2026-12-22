// What every route shares: how a wrong address, a wrong method and a wrong body
// are answered. Through a real server, so the wiring is what is tested.
import net from 'node:net'
import test from 'node:test'
import assert from 'node:assert/strict'
import { countItems } from '../../apps/server/core/db/items.ts'
import * as spaces from '../../apps/server/core/db/spaces.ts'
import { createServer } from '../../apps/server/router.ts'
import { call } from '../helpers/call.ts'
import { listenOnLoopback } from '../helpers/http.ts'
import { fresh, save, u } from '../helpers/library.ts'

test('an address nothing answers is a JSON 404 for every method, never the web page', async () => {
  fresh()
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
    for (const path of ['/api/nothing', '/api/v1/nothing', '/api/v1/items/%E0%A4%A']) {
      const r = await call(method, path)
      assert.equal(r.status, 404, `${method} ${path}`)
      assert.equal(r.body.code, 'not_found')
      assert.equal(typeof r.body.error, 'string')
    }
})

// Shortcuts and scripts from before 2.0 still call it. A GET used to fall
// through to the web page, which reads as success.
test('the old save address fails plainly', async () => {
  fresh()
  for (const method of ['GET', 'POST']) {
    const r = await call(method, '/api/save', method === 'POST' ? { text: 'https://example.com' } : undefined)
    assert.deepEqual([r.status, r.body.code], [404, 'not_found'], method)
  }
  assert.equal(countItems(u), 0)
})

// The Telegram bot is gone (the iPhone app saves instead). Its settings
// address is not kept as a stub: it answers like any address nothing serves.
test('GET /api/v1/settings/telegram is 404', async () => {
  fresh()
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const r = await call(method, '/api/v1/settings/telegram', method === 'PUT' ? { botToken: 't' } : undefined)
    assert.deepEqual([r.status, r.body.code], [404, 'not_found'], method)
  }
})

test('a known address asked with the wrong method is a 405', async () => {
  fresh()
  const r = await call('PUT', '/api/v1/status', {})
  assert.deepEqual([r.status, r.body.code], [405, 'method_not_allowed'])
})

test('a body that is not JSON is a 400, not a server error', async () => {
  fresh()
  const r = await call('POST', '/api/v1/spaces', '{')
  assert.deepEqual([r.status, r.body.code], [400, 'bad_json'])
})

test('a body of the wrong shape is refused, and nothing is saved', async () => {
  fresh()
  const item = save({ tags: ['kept'] })
  for (const [method, path, body] of [
    ['POST', '/api/v1/spaces', null],
    ['POST', '/api/v1/spaces', []],
    ['POST', '/api/v1/spaces', { name: { a: 1 } }],
    ['POST', '/api/v1/spaces', { name: 'x', tags: 'notalist' }],
    ['PATCH', `/api/v1/items/${item.id}`, { tags: [1, null, { a: 1 }] }],
    ['POST', '/api/v1/items', { url: { a: 1 } }],
    ['POST', '/api/v1/ask', { question: ['a'] }],
  ] as const) {
    const r = await call(method, path, body)
    assert.deepEqual([r.status, r.body.code], [400, 'invalid_input'], `${path} ${JSON.stringify(body)}`)
  }
  assert.deepEqual(spaces.all(u), [])
  assert.equal(countItems(u), 1)
})

test('the answer to a wrong body names the field', async () => {
  fresh()
  const r = await call('POST', '/api/v1/spaces', { name: 'x', tags: ['ok', 7] })
  assert.match(String(r.body.error), /tags/)
})

// `GET //` is a valid request and not a valid URL. Parsed outside the router's
// try, it ended the process, and it needed no password.
test('an address that cannot be read is refused, and the server goes on', async () => {
  fresh()
  const server = createServer()
  const port = await listenOnLoopback(server)
  const raw = (text: string) =>
    new Promise<string>((resolve, reject) => {
      let got = ''
      const s = net.connect(port, '127.0.0.1', () => s.end(text))
      s.on('data', d => {
        got += d
      })
      // No answer at all is a failure to report, not a reason to wait for ever.
      s.setTimeout(1000, () => s.destroy())
      s.on('close', () => resolve(got))
      s.on('error', reject)
    })
  assert.match(await raw('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /^HTTP\/1.1 400 .*bad_address/s)
  assert.match(await raw('GET /api/health HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n'), /^HTTP\/1.1 \d/)
  assert.match(await raw('GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /"ok":true/)
  server.close()
})
