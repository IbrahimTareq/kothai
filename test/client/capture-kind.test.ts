// What the capture box saves a piece of text as. Before notes, anything that was
// not a bare link was refused with a hint; now only blank input is.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captureKind } from '../../apps/web/domain/detect.ts'

test('a lone link is a link; anything else written is a note; blank is nothing', () => {
  assert.equal(captureKind('https://a.com'), 'link')
  assert.equal(captureKind('  https://a.com/x?y=1  '), 'link', 'surrounding space is not text')
  assert.equal(captureKind('buy milk'), 'note')
  assert.equal(captureKind('see https://a.com'), 'note', 'a link with words round it is a note')
  assert.equal(captureKind('a.com'), 'note', 'the server would refuse it as a link')
  assert.equal(captureKind('  '), null)
  assert.equal(captureKind(''), null)
})
