import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fullHost, linkStep, readLink, readScan } from '../../apps/mobile/src/lib/phoneCode.ts'

const code = 'AbC-_1234567890abcdefghijklmnopqrstuvwxyz12'

const servers = [
  'https://kothai.test',
  'http://192.168.1.5:5173',
  'http://[fd7a:115c:a1e0::1]:5173',
  'HTTPS://Kothai.Tail1234.ts.net',
]

const refused = [
  // The name before the @ is what a person reads; the host after it gets the code.
  'https://kothai.com@evil.test',
  'https://me:pw@evil.test',
  'https://evil.test\\@kothai.com',
  'ftp://kothai.test',
  'javascript:alert(1)',
  'kothai://kothai.test',
  'javascript:https://kothai.test',
  'kothai.test',
  'https://',
  'https://kothai.test/',
  'https://kothai.test/path',
  'https://kothai.test?a=1',
  'https://kothai.test a',
  'https://kothai.test\n',
]

const badCodes = ['', 'x'.repeat(19), 'x'.repeat(101), `${code}/x`, `${code}?x`, `${code}#x`, `${code}\n`]

test('a scanned connect address gives the server and the code', () => {
  assert.equal(code.length, 43)
  for (const server of servers) assert.deepEqual(readScan(`${server}/connect#${code}`), { server, code })
})

test('a scan of anything else is refused', () => {
  for (const server of refused.filter(s => s !== 'https://kothai.test/'))
    assert.equal(readScan(`${server}/connect#${code}`), null, server)
  for (const bad of badCodes) assert.equal(readScan(`https://kothai.test/connect#${bad}`), null, bad)
  for (const text of [
    'https://kothai.test/connect',
    `https://kothai.test/other#${code}`,
    `https://kothai.test//connect#${code}`,
    'javascript:alert(1)',
    'WIFI:S:x;;',
    '',
  ])
    assert.equal(readScan(text), null, text)
})

test('a link gives the server and the code', () => {
  for (const server of servers) assert.deepEqual(readLink({ server, code }), { server, code })
})

test('a link with a bad or missing part is refused', () => {
  for (const server of refused) assert.equal(readLink({ server, code }), null, server)
  for (const bad of badCodes) assert.equal(readLink({ server: 'https://kothai.test', code: bad }), null, bad)
  assert.equal(readLink({ code }), null)
  assert.equal(readLink({ server: 'https://kothai.test' }), null)
  assert.equal(readLink({}), null)
})

test('what a link leads to depends on where this phone is connected', () => {
  const link = { server: 'https://Kothai.test', code }
  assert.equal(linkStep(null, null), 'bad')
  assert.equal(linkStep({ server: 'https://kothai.test' }, null), 'bad')
  assert.equal(linkStep(null, link), 'connect')
  assert.equal(linkStep({ server: 'https://kothai.TEST/' }, link), 'library')
  assert.equal(linkStep({ server: 'https://other.test' }, link), 'switch')
  assert.equal(linkStep({ server: 'http://kothai.test' }, link), 'switch')
})

test('the address in a question is whole: its port, and any www', () => {
  assert.equal(fullHost('https://www.kothai.test:8443'), 'www.kothai.test:8443')
  const long = `kothai.com.${'a'.repeat(200)}.evil.test`
  assert.equal(fullHost(`https://${long}`), long)
})

test('an http address says so, so it cannot pass for the https one', () => {
  assert.equal(fullHost('http://kothai.test'), 'http://kothai.test')
  assert.equal(fullHost('HTTPS://kothai.test'), 'kothai.test')
  assert.equal(fullHost('http://[fd7a:115c:a1e0::1]:5173'), 'http://[fd7a:115c:a1e0::1]:5173')
})
