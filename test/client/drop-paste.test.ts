// What a drop or a paste on the board saves. Text in a paste belongs to whatever
// field has focus; only files are saved from the board.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filesFrom } from '../../apps/web/app/useDropAndPaste.ts'

test('only files come out of a drop or a paste', () => {
  const a = new File(['a'], 'a.png', { type: 'image/png' })
  const b = new File(['b'], 'b.pdf', { type: 'application/pdf' })
  // The shape a browser hands over: the text sits in `items` and `getData`,
  // never in `files`.
  const data = {
    types: ['text/plain', 'Files'],
    items: [{ kind: 'string', type: 'text/plain' }, { kind: 'file' }, { kind: 'file' }],
    files: [a, b],
    getData: (t: string) => (t === 'text/plain' ? 'hello' : ''),
  } as unknown as DataTransfer
  assert.deepEqual(filesFrom(data), [a, b])
  assert.deepEqual(filesFrom(null), [], 'a paste with no clipboard data')
})
