// Frames wait on disk between a post's fetch and its extract.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// config.ts freezes the data dir at import.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-frames-'))
const { framesDir, readFrames, sweepFrames } = await import('../../../apps/server/understand/frames.ts')

const write = (itemId: string, ...names: string[]) => {
  mkdirSync(framesDir(itemId), { recursive: true })
  for (const name of names) writeFileSync(path.join(framesDir(itemId), name), '')
}

test('readFrames reads times from names, ordered', () => {
  write('a', 'f-12000.jpg', 'f-00000.jpg', 'f-02500.jpg', 'video.mp4')
  assert.deepEqual(readFrames('a'), [
    { file: path.join(framesDir('a'), 'f-00000.jpg'), at: 0 },
    { file: path.join(framesDir('a'), 'f-02500.jpg'), at: 2.5 },
    { file: path.join(framesDir('a'), 'f-12000.jpg'), at: 12 },
  ])
  assert.deepEqual(readFrames('none'), [])
})

test('sweepFrames removes folders of items keep rejects, and leaves the rest', async () => {
  write('kept', 'f-00000.jpg')
  write('dropped', 'f-00000.jpg')
  await sweepFrames(id => id === 'kept')
  assert.deepEqual([existsSync(framesDir('kept')), existsSync(framesDir('dropped'))], [true, false])
})

// basename let '..' through, and clearFrames would have removed DATA_DIR whole.
test('framesDir refuses anything that is not an item id', () => {
  for (const id of ['', '.', '..', '../x', 'a/b', 'a.b']) assert.throws(() => framesDir(id), /not an item id/, id)
  assert.equal(framesDir('3f2a-b_1'), path.join(process.env.KOTHAI_DATA_DIR ?? '', 'frames', '3f2a-b_1'))
})
