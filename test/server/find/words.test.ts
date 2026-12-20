// What the word index is given, whatever script it is in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toIndex } from '../../../apps/server/find/words.ts'

test('a word inside text written without spaces is set apart', () => {
  assert.equal(toIndex('使用React开发'), '使用 React 开发')
  assert.equal(toIndex('2024年のiPhoneケース'), '2024 年の iPhone ケース')
  assert.equal(toIndex('ใช้ React'), 'ใช้ React')
})

test('text in scripts that have spaces loses its accents and nothing else', () => {
  assert.equal(toIndex('Kyoto café, 2024!'), 'Kyoto cafe, 2024!')
  // The tilde here has no letter of its own to live in, and counts as Thai by
  // script extension: it cut the word in three.
  assert.equal(toIndex('hag\u0303ua'), 'hagua')
  for (const s of ['ঢাকা থেকে', 'الصور', '한국어 검색', 'ガイド', '']) assert.equal(toIndex(s), s)
})
