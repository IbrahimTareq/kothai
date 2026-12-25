// Compressed answers (apps/server/lib/http.ts). Nothing was compressed, so a phone
// fetched the 520 KB bundle and 140 KB board pages whole, at three times the bytes.
//
// Over a real socket with node:http: fetch unpacks a body by itself, and would
// hide whether one was packed.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, get } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { json, sendFile } from '../../../apps/server/lib/http.ts'
import { listenOnLoopback } from '../../helpers/http.ts'

const TMP = mkdtempSync(path.join(tmpdir(), 'kothai-compression-'))
const GZIP = { 'accept-encoding': 'gzip, deflate, br' }
const BOARD = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, title: 'অনেক কথা, a saved page' })) }
const SCRIPT = 'export const one = 1\n'.repeat(500)

interface Answer {
  status: number | undefined
  headers: IncomingHttpHeaders
  body: Buffer
}

async function ask(
  handler: (req: IncomingMessage, res: ServerResponse) => unknown,
  headers: Record<string, string>,
): Promise<Answer> {
  const server = createServer(handler)
  const port = await listenOnLoopback(server)
  try {
    return await new Promise((resolve, reject) => {
      get({ port, host: '127.0.0.1', headers }, res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      }).on('error', reject)
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

const askJson = (body: unknown, headers: Record<string, string>) => ask((_, res) => json(res, 200, body), headers)

function askFile(name: string, type: string, contents: string, headers: Record<string, string>): Promise<Answer> {
  const file = path.join(TMP, name)
  writeFileSync(file, contents)
  return ask((req, res) => sendFile(req, res, file, { 'Content-Type': type, 'Cache-Control': 'no-cache' }), headers)
}

test('a big JSON answer is compressed for a client that takes gzip', async () => {
  const r = await askJson(BOARD, GZIP)
  assert.equal(r.headers['content-encoding'], 'gzip')
  assert.equal(r.headers.vary, 'Accept-Encoding')
  assert.ok(r.body.length < JSON.stringify(BOARD).length / 3)
  assert.deepEqual(JSON.parse(gunzipSync(r.body).toString()), BOARD)
})

test('a client that does not take gzip gets plain JSON', async () => {
  for (const headers of [{}, { 'accept-encoding': 'br' }, { 'accept-encoding': 'gzip;q=0, br' }]) {
    const r = await askJson(BOARD, headers as Record<string, string>)
    assert.equal(r.headers['content-encoding'], undefined)
    assert.deepEqual(JSON.parse(r.body.toString()), BOARD)
  }
})

test('a small JSON answer is left alone', async () => {
  const r = await askJson({ ok: true }, GZIP)
  assert.equal(r.headers['content-encoding'], undefined)
  assert.equal(r.body.toString(), '{"ok":true}')
})

test('the built app is compressed', async () => {
  const r = await askFile('app.js', 'text/javascript; charset=utf-8', SCRIPT, GZIP)
  assert.equal(r.status, 200)
  assert.equal(r.headers['content-encoding'], 'gzip')
  assert.equal(r.headers.vary, 'Accept-Encoding')
  assert.equal(gunzipSync(r.body).toString(), SCRIPT)
})

test('a compressed file still answers 304 to its own ETag', async () => {
  const type = 'text/css; charset=utf-8'
  const file = path.join(TMP, 'app.css')
  writeFileSync(file, SCRIPT)
  const send = (headers: Record<string, string>) =>
    ask((req, res) => sendFile(req, res, file, { 'Content-Type': type, 'Cache-Control': 'no-cache' }), headers)
  const packed = await send(GZIP)
  const plain = await send({})
  assert.notEqual(packed.headers.etag, plain.headers.etag, 'different bytes need different strong ETags')
  const again = await send({ ...GZIP, 'if-none-match': String(packed.headers.etag) })
  assert.equal(again.status, 304)
  assert.equal(again.body.length, 0)
})

test('a picture is sent as it is: it is compressed already', async () => {
  const r = await askFile('one.jpg', 'image/jpeg', SCRIPT, GZIP)
  assert.equal(r.headers['content-encoding'], undefined)
  assert.equal(r.headers['content-length'], String(SCRIPT.length))
  assert.equal(r.body.toString(), SCRIPT)
})

test('a part of a file is counted in the file’s own bytes, so it is never compressed', async () => {
  const r = await askFile('part.js', 'text/javascript', SCRIPT, { ...GZIP, range: 'bytes=0-9' })
  assert.equal(r.status, 206)
  assert.equal(r.headers['content-encoding'], undefined)
  assert.equal(r.body.toString(), SCRIPT.slice(0, 10))
})
