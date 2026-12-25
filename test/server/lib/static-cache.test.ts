// Tests for the caching half of apps/server/lib/http.ts. Before this,
// every response carried only Content-Type, so each reload of Everything
// re-downloaded every thumbnail in full (hundreds of files, ~190KB average).
// Two different policies are needed, which is why cacheControlFor is pure and
// tested separately from the 304 plumbing:
//   - pictures are served under an id that outlives the bytes, so they must
//     revalidate rather than be pinned — hence ETag/Last-Modified. Who may see
//     one, and as what, is routes/files.ts (test/server/routes/files.test.ts).
//   - dist/assets/* is Vite output with a content hash in the filename, so a
//     changed file is a changed URL and it can be cached immutably forever.
//     index.html has no hash and gates every deploy, so it must never be.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { IncomingHttpHeaders, OutgoingHttpHeader, OutgoingHttpHeaders } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { cacheControlFor, sendFile } from '../../../apps/server/lib/http.ts'

const TMP = mkdtempSync(path.join(tmpdir(), 'kothai-static-'))
const AS = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private' }

function fakeReq(headers: IncomingHttpHeaders = {}): IncomingMessage {
  const req = new IncomingMessage(new Socket())
  req.method = 'GET'
  req.headers = headers
  return req
}

interface Sent {
  code: number | null
  headers: Record<string, string>
  body: Buffer | string | undefined
  ended: boolean
}

// A real ServerResponse with writeHead/end swapped for recorders. It has to be
// a real one because sendFile is typed against node:http, and the recorders
// are what make it readable: a ServerResponse with no socket keeps nothing —
// getHeaders() comes back empty for headers handed to writeHead.
function fakeRes(): { raw: ServerResponse; sent: Sent } {
  const raw = new ServerResponse(fakeReq())
  const sent: Sent = { code: null, headers: {}, body: undefined, ended: false }
  raw.writeHead = (
    code: number,
    a?: string | OutgoingHttpHeaders | OutgoingHttpHeader[],
    b?: OutgoingHttpHeaders | OutgoingHttpHeader[],
  ) => {
    // node's writeHead also has a (code, statusMessage, headers) overload; the
    // recorder has to accept it to be assignable, though sendFile only ever
    // calls the two-argument form.
    const headers = typeof a === 'string' ? b : a
    sent.code = code
    sent.headers = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]))
    return raw
  }
  // A file is streamed: its chunks, then an end with nothing, and whoever is
  // piping waits to be told that it has all gone.
  const chunks: Buffer[] = []
  raw.write = (chunk: unknown) => {
    chunks.push(Buffer.from(chunk as Buffer))
    return true
  }
  raw.end = () => {
    sent.body = chunks.length ? Buffer.concat(chunks) : undefined
    sent.ended = true
    raw.emit('finish')
    raw.emit('close')
    return raw
  }
  return { raw, sent }
}

function writeUpload(name: string, contents: string) {
  const abs = path.join(TMP, name)
  writeFileSync(abs, contents)
  return abs
}

// ---- cacheControlFor (pure policy) -------------------------------------

test('hashed build assets are cached immutably — a new build is a new URL', () => {
  const cc = cacheControlFor('/assets/index-CKKCRydn.js')
  assert.match(cc, /immutable/)
  assert.match(cc, /max-age=31536000/)
})

test('index.html is never cached immutably, so a deploy is picked up at once', () => {
  for (const p of ['/', '/index.html', '/everything', '/settings']) {
    const cc = cacheControlFor(p)
    assert.doesNotMatch(cc, /immutable/, `${p} must revalidate`)
    assert.match(cc, /no-cache/, `${p} must revalidate`)
  }
})

// ---- validators and 304 ------------------------------------------------

test('a thumbnail is served with the validators a 304 needs', async () => {
  writeUpload('meta-one.jpg', 'imagebytes')
  const { raw, sent } = fakeRes()
  await sendFile(fakeReq(), raw, path.join(TMP, 'meta-one.jpg'), AS)

  assert.equal(sent.code, 200)
  assert.equal(sent.headers['content-type'], 'image/jpeg')
  assert.ok(sent.headers.etag, 'needs an ETag to revalidate against')
  assert.ok(sent.headers['last-modified'], 'needs Last-Modified')
  assert.ok(sent.headers['cache-control'])
  assert.equal(sent.body?.toString(), 'imagebytes')
})

test('a matching If-None-Match gets a bodyless 304 instead of the bytes again', async () => {
  writeUpload('meta-two.jpg', 'imagebytes')
  const first = fakeRes()
  await sendFile(fakeReq(), first.raw, path.join(TMP, 'meta-two.jpg'), AS)

  const { raw, sent } = fakeRes()
  await sendFile(fakeReq({ 'if-none-match': first.sent.headers.etag }), raw, path.join(TMP, 'meta-two.jpg'), AS)

  assert.equal(sent.code, 304)
  assert.ok(!sent.body || sent.body.length === 0, '304 must carry no body')
  assert.equal(sent.headers.etag, first.sent.headers.etag)
  assert.ok(sent.headers['cache-control'], '304 still refreshes the freshness policy')
})

test('re-enriching a note changes the ETag, so the stale thumbnail is replaced', async () => {
  const abs = writeUpload('meta-three.jpg', 'old-thumbnail')
  const first = fakeRes()
  await sendFile(fakeReq(), first.raw, path.join(TMP, 'meta-three.jpg'), AS)

  writeFileSync(abs, 'a-completely-new-thumbnail')
  const { raw, sent } = fakeRes()
  await sendFile(fakeReq({ 'if-none-match': first.sent.headers.etag }), raw, path.join(TMP, 'meta-three.jpg'), AS)

  assert.equal(sent.code, 200)
  assert.equal(sent.body?.toString(), 'a-completely-new-thumbnail')
  assert.notEqual(sent.headers.etag, first.sent.headers.etag)
})

test('a same-size overwrite still changes the ETag — size alone is not enough', async () => {
  const abs = writeUpload('meta-four.jpg', 'aaaaaaaa')
  const before = fakeRes()
  await sendFile(fakeReq(), before.raw, abs, AS)
  // Same byte length, later mtime: the exact shape of an in-place re-enrich.
  writeFileSync(abs, 'bbbbbbbb')
  const later = new Date(Date.now() + 5000)
  utimesSync(abs, later, later)
  const after = fakeRes()
  await sendFile(fakeReq(), after.raw, abs, AS)
  assert.notEqual(after.sent.headers.etag, before.sent.headers.etag)
})

test('If-Modified-Since alone also gets a 304', async () => {
  writeUpload('meta-five.jpg', 'imagebytes')
  const first = fakeRes()
  await sendFile(fakeReq(), first.raw, path.join(TMP, 'meta-five.jpg'), AS)

  const { raw, sent } = fakeRes()
  await sendFile(
    fakeReq({ 'if-modified-since': first.sent.headers['last-modified'] }),
    raw,
    path.join(TMP, 'meta-five.jpg'),
    AS,
  )
  assert.equal(sent.code, 304)
})

test('a non-matching If-None-Match still gets the full body', async () => {
  writeUpload('meta-six.jpg', 'imagebytes')
  const { raw, sent } = fakeRes()
  await sendFile(fakeReq({ 'if-none-match': '"not-the-right-etag"' }), raw, path.join(TMP, 'meta-six.jpg'), AS)

  assert.equal(sent.code, 200)
  assert.equal(sent.body?.toString(), 'imagebytes')
})

test('a missing upload is still a plain 404, not a cached one', async () => {
  const { raw, sent } = fakeRes()
  await sendFile(fakeReq(), raw, path.join(TMP, 'nope.jpg'), AS)
  assert.equal(sent.code, 404)
})
