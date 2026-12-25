// The fetch every link scrape goes through: the http(s) pre-filter, and proof
// that get() really routes through the SSRF guard in apps/server/lib/ssrf.ts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeEntities } from '../../../apps/server/links/entities.ts'
import { isSafeFetchUrl, isTransient, get } from '../../../apps/server/links/fetch.ts'

test('isSafeFetchUrl: allows http(s), rejects data: URLs and malformed input (attacker-controlled thumb/og:image guard)', () => {
  assert.equal(isSafeFetchUrl('https://scontent.cdninstagram.com/x.jpg'), true)
  assert.equal(isSafeFetchUrl('http://example.com/x.jpg'), true)
  assert.equal(isSafeFetchUrl('data:image/jpeg;base64,/9j/xyz'), false)
  assert.equal(isSafeFetchUrl('file:///etc/passwd'), false)
  assert.equal(isSafeFetchUrl('not a url'), false)
})

test('get: rejects non-http(s) URLs before ever calling fetch (no network I/O — the guard throws first)', async () => {
  await assert.rejects(() => get('data:text/plain,hi', 'text/plain'), /unsupported URL scheme/)
})

// The scheme check alone never stopped these — http://169.254.169.254 is a
// perfectly valid http(s) URL. These assert get() actually routes through
// apps/server/lib/ssrf.ts (which owns the range rules and their own tests), rather
// than that the ranges themselves are right.
test('get: rejects internal and loopback addresses — the SSRF guard is wired into the real fetch path', async () => {
  await assert.rejects(() => get('http://169.254.169.254/latest/meta-data/', '*/*'), /blocked address/)
  await assert.rejects(() => get('http://127.0.0.1:5173/api/v1/export', '*/*'), /blocked (address|port)/)
  await assert.rejects(() => get('http://[::1]/', '*/*'), /blocked address/)
})

test('get: rejects a non-web port, so a stashed link cannot probe internal services', async () => {
  await assert.rejects(() => get('http://example.com:6379/', '*/*'), /blocked port/)
})

test('isTransient: what may pass is asked for again, a definite no is not', () => {
  const http = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })
  const dns = (code: string) => Object.assign(new Error('cannot resolve example.com'), { code })
  // A link saved while this machine has no network is not a dead link.
  for (const e of [http(429), http(503), new TypeError('fetch failed'), dns('EAI_AGAIN')])
    assert.equal(isTransient(e), true, e.message)
  for (const e of [http(404), http(403), dns('ENOTFOUND'), new Error('blocked address')])
    assert.equal(isTransient(e), false, e.message)
})

// String.fromCodePoint threw a RangeError on &#99999999;, and every HTML page's
// <title> goes through here on the way to isWall: one typo failed the whole fetch.
test('decodeEntities: a code point that is no character stays as written', () => {
  assert.equal(decodeEntities('A &#99999999; title'), 'A &#99999999; title')
  assert.equal(decodeEntities('&#x110000; &#xD800; &#55296;'), '&#x110000; &#xD800; &#55296;')
  assert.equal(decodeEntities('&#233;t&#xE9; &#x1F35E;'), 'été 🍞')
})
