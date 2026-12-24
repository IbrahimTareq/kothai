import { test } from 'node:test'
import assert from 'node:assert/strict'
import { savePhotos } from '../../apps/mobile/src/lib/photos.ts'

test("a photo's copy goes once it is saved, and one still waiting is left", async () => {
  const log: string[] = []
  const work = savePhotos(
    ['a', 'b', 'c'],
    async p => {
      log.push(`save ${p}`)
      if (p === 'b') throw new Error('full')
      return p
    },
    p => log.push(`drop ${p}`),
  )
  await assert.rejects(work, /full/)
  assert.deepEqual(log, ['save a', 'drop a', 'save b'])
})
