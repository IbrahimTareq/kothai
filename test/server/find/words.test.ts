// What counts as a word in a search, whatever script it is in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spaced } from '../../../apps/server/find/words.ts'

test('a word inside text written without spaces is set apart for the index', () => {
  assert.equal(spaced('使用React开发'), '使用 React 开发')
  assert.equal(spaced('2024年のiPhoneケース'), '2024 年の iPhone ケース')
  assert.equal(spaced('ใช้ React'), 'ใช้ React')
})

test('text in scripts that have spaces is left alone', () => {
  for (const s of ['Kyoto café, 2024!', 'ঢাকা থেকে', 'الصور', '한국어 검색', '']) assert.equal(spaced(s), s)
})
