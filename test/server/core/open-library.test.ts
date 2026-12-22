// Opening the library at start: a merge that fails must not stop the server.
import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Before anything imports config.ts, which freezes its paths at import time.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-open-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
after(() => rmSync(DATA_DIR, { recursive: true, force: true }))

const realMerge = await import('../../../apps/server/core/merge-duplicates.ts')
mock.module('../../../apps/server/core/merge-duplicates.ts', {
  exports: {
    ...realMerge,
    mergeDuplicates: async () => {
      throw new Error('disk on fire')
    },
  },
})

const { openOrMoveLibrary } = await import('../../../apps/server/core/open-library.ts')
const { db } = await import('../../../apps/server/core/db/open.ts')

test('a merge that fails at start leaves the library open, and says why in one line', async () => {
  const error = mock.method(console, 'error', () => {})

  await openOrMoveLibrary()
  error.mock.restore()

  assert.ok(db().prepare('SELECT 1 AS one').get())
  assert.deepEqual(
    error.mock.calls.map(c => c.arguments),
    [
      [
        '[library] could not merge cards that share a link: disk on fire; they stay as they are and the merge is tried again next start',
      ],
    ],
  )
})
