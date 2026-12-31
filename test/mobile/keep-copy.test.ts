// Saving a backup on Android: the file is made where the person said before the
// library is downloaded into it, so a download that fails must take it away again.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const phone = { place: 'content://downloads/1' as string | null, fails: '', did: [] as string[] }
Object.assign(globalThis, { phone })
const stub = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native') return stub(`export const Platform = { OS: 'android' }; export const Share = {}`)
    if (specifier.endsWith('modules/kothai-share'))
      return stub(`const p = globalThis.phone
        const step = async name => { p.did.push(name); if (p.fails === name) throw new Error(name) }
        export const saveAs = async () => { await step('ask'); return p.place }
        export const fill = () => step('fill')
        export const unsave = () => step('unsave')`)
    if (specifier === 'expo-file-system')
      return stub(`const p = globalThis.phone
        export const Paths = { cache: { uri: 'file:///cache/' } }
        export class Directory { create() {} }
        export class File {
          uri = 'file:///cache/viewer/backup/b'
          exists = true
          delete() { p.did.push('delete copy') }
          static async downloadFileAsync() { p.did.push('download'); if (p.fails === 'download') throw new Error('download') }
        }`)
    return next(specifier, context)
  },
})
const { keepCopy } = await import('../../apps/mobile/src/lib/library.ts')
const run = (over: Partial<typeof phone>) => {
  Object.assign(phone, { place: 'content://downloads/1', fails: '', did: [] }, over)
  return keepCopy('https://h/api/v1/backups/now', 'b.tar.gz', 't')
}

test('it asks where first, then downloads, and leaves no copy in the app', async () => {
  assert.equal(await run({}), true)
  assert.deepEqual(phone.did, ['ask', 'download', 'fill', 'delete copy'])
})

test('going back downloads nothing', async () => {
  assert.equal(await run({ place: null }), false)
  assert.deepEqual(phone.did, ['ask'])
})

test('a failed download or write leaves no empty backup where it was to be saved', async () => {
  await assert.rejects(run({ fails: 'download' }), /download/)
  assert.deepEqual(phone.did, ['ask', 'download', 'unsave', 'delete copy'])
  await assert.rejects(run({ fails: 'fill' }), /fill/)
  assert.deepEqual(phone.did, ['ask', 'download', 'fill', 'unsave', 'delete copy'])
})
