import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isOneOf } from '../../scripts/eval/same-folder.ts'

test('a folder is told by what it is, not by how its path is spelled', () => {
  const root = mkdtempSync(join(tmpdir(), 'kothai-eval-'))
  const live = join(root, 'data')
  const copy = join(root, 'copy')
  mkdirSync(live)
  mkdirSync(copy)
  symlinkSync(live, join(root, 'link'))

  assert.equal(isOneOf(live, [live]), true)
  assert.equal(isOneOf(join(root, 'link'), [live]), true)
  assert.equal(isOneOf(live, [copy, join(root, 'link')]), true)
  assert.equal(isOneOf(copy, [live, join(root, 'nowhere')]), false)
})
