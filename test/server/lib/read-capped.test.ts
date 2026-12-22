// readCapped: a fetched page's body, read no further than its cap.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { readCapped, readCappedBytes } from '../../../apps/server/lib/ssrf.ts'

const MB = 1024 * 1024

test('a page body past its cap is cut off while it streams', async t => {
  const chunk = Buffer.alloc(64 * 1024, 'a')
  let sent = 0
  let ended: (how: { finished: boolean; sent: number }) => void
  const closed = new Promise<{ finished: boolean; sent: number }>(r => {
    ended = r
  })
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.on('close', () => ended({ finished: res.writableFinished, sent }))
    const pump = () => {
      while (sent < 100 * MB && !res.destroyed) {
        sent += chunk.length
        if (!res.write(chunk)) return void res.once('drain', pump)
      }
      res.end()
    }
    pump()
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })

  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
  const body = await readCapped(res, 5 * MB)
  assert.equal(body.length, 5 * MB)
  // A body left unread holds its connection open, with the server waiting on it.
  let timer: NodeJS.Timeout | undefined
  const left = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('the connection was left open')), 10_000)
  })
  const { finished, sent: total } = await Promise.race([closed, left]).finally(() => clearTimeout(timer))
  assert.equal(finished, false, 'the server never got to send the whole body')
  assert.ok(total < 50 * MB, `the server sent ${Math.round(total / MB)} MB`)
})

test('a body under its cap is read whole, as UTF-8', async () => {
  assert.equal(await readCapped(new Response('café'), 5 * MB), 'café')
  assert.equal(await readCapped(new Response(null), 5 * MB), '')
})

// An article's pictures share one budget: counted as each chunk arrives, so
// four arriving at once cannot each take the whole of it.
test('reads drawing on one budget stop together once it is spent', async () => {
  const pulls = [0, 0]
  const body = (i: number) =>
    new Response(
      new ReadableStream(
        {
          pull: c => {
            pulls[i]++
            c.enqueue(new Uint8Array(100))
          },
        },
        { highWaterMark: 0 },
      ),
    )
  const shared = { left: 450 }
  const [a, b] = await Promise.all([readCappedBytes(body(0), 10_000, shared), readCappedBytes(body(1), 10_000, shared)])
  assert.ok(shared.left <= 0)
  // Past it by at most the chunk each read already had in flight.
  assert.ok(a.length + b.length <= 650, `read ${a.length + b.length} bytes`)
  assert.ok(pulls[0] + pulls[1] <= 7, `pulled ${pulls[0] + pulls[1]} chunks`)
})
