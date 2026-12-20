// How a vector is stored and compared.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cosine,
  decodeEmbedding,
  encodeEmbedding,
  packVector,
  unpackVector,
} from '../../../apps/server/data/embedding.ts'

const vec = (n: number) => Array.from({ length: n }, (_, i) => Math.sin(i))
const closeTo = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps

// decodeEmbedding correctly answers `Float32Array | null` — NULL and an empty
// blob are real cases it has its own tests for. Where a vector was just
// written, the null half is a failure, not an outcome.
function decoded(blob: Uint8Array | null): Float32Array {
  const back = decodeEmbedding(blob)
  assert.ok(back, 'expected a decodable vector')
  return back
}

test('encode/decode round-trips a vector within float32 precision', () => {
  const original = vec(8)
  const back = decoded(encodeEmbedding(original))
  assert.equal(back.length, 8)
  for (let i = 0; i < original.length; i++) {
    assert.ok(closeTo(back[i], original[i]), `component ${i}: ${back[i]} vs ${original[i]}`)
  }
})

test('encode produces exactly 4 bytes per dimension — the whole point of the change', () => {
  const bytes = encodeEmbedding(vec(1024))
  assert.ok(bytes)
  assert.equal(bytes.byteLength, 4096)
})

test('encode returns null for the absent cases, so the column holds NULL rather than an empty blob', () => {
  assert.equal(encodeEmbedding(null), null)
  assert.equal(encodeEmbedding(undefined), null)
  assert.equal(encodeEmbedding([]), null)
})

test('decode returns null for NULL and empty blobs', () => {
  assert.equal(decodeEmbedding(null), null)
  assert.equal(decodeEmbedding(undefined), null)
  assert.equal(decodeEmbedding(new Uint8Array(0)), null)
})

test('decode copies rather than viewing, so a blob at a non-multiple-of-4 offset still decodes', () => {
  // node:sqlite hands back a Uint8Array that may be a view into a larger
  // buffer at an arbitrary offset. Constructing a Float32Array directly over
  // an unaligned offset throws, so the decoder has to copy.
  const encoded = encodeEmbedding([1, 2, 3, 4])
  assert.ok(encoded)
  const bytes = new Uint8Array(encoded)
  const backing = new Uint8Array(bytes.byteLength + 1)
  backing.set(bytes, 1)
  const unaligned = backing.subarray(1)
  assert.equal(unaligned.byteOffset, 1)
  assert.deepEqual([...decoded(unaligned)], [1, 2, 3, 4])
})

test('cosine: identical → 1, orthogonal → 0, mismatched length → 0', () => {
  assert.ok(Math.abs(cosine([1, 0, 0], [1, 0, 0]) - 1) < 1e-9)
  assert.equal(cosine([1, 0, 0], [0, 1, 0]), 0)
  assert.equal(cosine([1, 2, 3], [1, 2]), 0)
  assert.equal(cosine(null, [1]), 0)
})

test('a packed vector is one byte per number and still points the same way', () => {
  const unpack = (b: Uint8Array | null) => Array.from(new Int8Array(b?.buffer ?? new ArrayBuffer(0)))
  // Small numbers, as a 768-wide unit vector has: scaled from -1..1 they would
  // keep four or five steps each.
  const a = vec(768).map(x => x / 30)
  const b = a.map((x, i) => x + Math.cos(i * 7) / 60)
  const packed = packVector(a)
  assert.equal(packed?.byteLength, 768)
  assert.ok(cosine(a, unpack(packed)) > 0.9999)
  assert.ok(closeTo(cosine(unpack(packed), unpack(packVector(b))), cosine(a, b), 0.002))
  assert.equal(packVector([]), null)
  assert.equal(packVector([0, 0]), null, 'a vector that points nowhere matches nothing')
})

test('packed vectors compare as the originals do, and never across sizes', () => {
  const a = vec(768)
  const b = vec(768).map((x, i) => x + Math.cos(i) / 2)
  const packed = [packVector(a), packVector(b), packVector(vec(384))].map(v => {
    assert.ok(v)
    return unpackVector(v)
  })
  assert.ok(closeTo(cosine(packed[0], packed[1]), cosine(a, b), 0.005))
  assert.equal(cosine(packed[0], packed[2]), 0)
})
