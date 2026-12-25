import assert from 'node:assert/strict'
import test from 'node:test'
import { type Attached, said, saveAll, whyNotAttach, willSave } from '../../apps/mobile/src/lib/attach.ts'

const file = (name: string, mime: string, mb = 1): Attached => ({ uri: name, name, mime, size: mb * 1024 * 1024 })
const photo = file('a.jpg', 'image/jpeg')
const pdf = file('b.pdf', 'application/pdf')

test('the sheet says what saving would do', () => {
  assert.equal(willSave('  ', []), '')
  assert.equal(willSave('https://www.github.com/a/b', []), 'Saves a link to github.com')
  assert.equal(willSave('see https://github.com/a/b', []), 'Saves a note', 'words round a link are a note')
  assert.equal(willSave('', [photo]), 'Saves a photo')
  assert.equal(willSave('hi', [photo, photo, pdf]), 'Saves a note, 2 photos and a PDF, each its own card')
})

test('what the server would refuse is said before it is sent', () => {
  assert.equal(whyNotAttach(photo), null)
  assert.equal(whyNotAttach(file('book.pdf', 'application/pdf', 200)), null)
  assert.match(whyNotAttach(file('big.pdf', 'application/pdf', 201)) ?? '', /too big.*200 MB/)
  assert.match(whyNotAttach(file('x.zip', 'application/zip')) ?? '', /photos, PDFs and recordings/)
})

test('one that is refused stays, with the reason, and the rest are saved', async () => {
  const dropped: string[] = []
  const seen: [string, string[], string][] = []
  const outcomes = await saveAll(
    'a note',
    [photo, pdf],
    {
      save: async () => ({ kind: 'saved', id: '1' }),
      saveFile: async f => (f === photo ? { kind: 'refused', message: 'Not a picture.' } : { kind: 'unreachable' }),
      drop: f => dropped.push(f.name),
    },
    (text, files, problem) => seen.push([text, files.map(f => f.name), problem]),
  )
  assert.deepEqual(seen.at(-1), ['', ['a.jpg'], 'a.jpg: Not a picture.'])
  assert.deepEqual(dropped, ['b.pdf'], 'the only copy of one still here is kept')
  assert.equal(said(outcomes), 'Saved on this phone, will send when Kothai can reach your server')
})

test('a picked copy is dropped as each is handed over, not at the end', async () => {
  const log: string[] = []
  const work = saveAll(
    '',
    [photo, pdf],
    {
      save: async () => ({ kind: 'saved', id: '1' }),
      saveFile: async f => {
        log.push(`save ${f.name}`)
        if (f === pdf) throw new Error('full')
        return { kind: 'saved', id: '2' }
      },
      drop: f => log.push(`drop ${f.name}`),
    },
    () => {},
  )
  await assert.rejects(work, /full/)
  assert.deepEqual(log, ['save a.jpg', 'drop a.jpg', 'save b.pdf'])
})
