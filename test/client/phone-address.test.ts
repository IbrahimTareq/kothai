// What the "Connect a phone" address field makes of what is typed: the origin
// that goes in the QR code, and whether a phone can reach it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { phoneAddress } from '../../apps/web/domain/phoneAddress.ts'

const cases: [string, string | null, string | null][] = [
  ['https://kothai.example.com', 'https://kothai.example.com', 'anywhere'],
  ['https://kothai.example.com/settings/', 'https://kothai.example.com', 'anywhere'],
  ['kothai.example.com', 'https://kothai.example.com', 'anywhere'],
  ['http://192.168.1.5:5173', 'http://192.168.1.5:5173', 'wifi'],
  ['192.168.1.5:5173', 'http://192.168.1.5:5173', 'wifi'],
  ['http://10.0.0.4', 'http://10.0.0.4', 'wifi'],
  ['http://172.31.0.1', 'http://172.31.0.1', 'wifi'],
  ['http://172.32.0.1', 'http://172.32.0.1', 'needs-https'],
  ['http://box.local:5173', 'http://box.local:5173', 'wifi'],
  ['http://100.101.1.1:5173', 'http://100.101.1.1:5173', 'tailscale'],
  ['http://100.128.0.1', 'http://100.128.0.1', 'needs-https'],
  ['http://box:5173', 'http://box:5173', 'needs-https'],
  ['http://localhost:5173', 'http://localhost:5173', 'this-computer'],
  ['localhost:5173', 'http://localhost:5173', 'this-computer'],
  ['http://127.0.0.1:5173', 'http://127.0.0.1:5173', 'this-computer'],
  ['http://[::1]:5173', 'http://[::1]:5173', 'this-computer'],
  ['', null, null],
  ['ftp://x', null, null],
  ['https://a@b.com', null, null],
]

for (const [typed, origin, reach] of cases)
  test(`${JSON.stringify(typed)} is ${reach ?? 'not an address'}`, () => {
    assert.deepEqual(phoneAddress(typed), origin === null ? null : { origin, reach })
  })

test('this computer’s network address stands in for localhost and for nothing else', () => {
  const at = (typed: string, network: string | null) => phoneAddress(typed, network)?.origin
  assert.equal(at('http://localhost:5173', 'http://mac.local:5173'), 'http://mac.local:5173')
  assert.equal(at('http://localhost:5173', null), 'http://localhost:5173')
  for (const own of ['https://kothai.example.com', 'http://192.168.1.5:5173'])
    assert.equal(at(own, 'http://mac.local:5173'), own)
})
