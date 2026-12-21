// The PDF reader: what it reads, and the limits on a child that reads it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PdfUnreadable, readPdf } from '../../../apps/server/lib/pdf.ts'
import { pdfBytes } from '../../helpers/pdf.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-pdf-'))
let n = 0
function file(bytes: Buffer | string) {
  const path = join(dir, `${++n}.pdf`)
  writeFileSync(path, bytes)
  return path
}
const fixture = (name: string) => new URL(`../../fixtures/pdf-child-${name}.ts`, import.meta.url).pathname
const lease = file(pdfBytes({ title: 'Lease agreement', pages: ['ouagadougou clause', 'second page'] }))
const unreadable = (reason: string) => (e: unknown) => e instanceof PdfUnreadable && e.reason === reason

test('the text and title of a PDF come back from the child', async () => {
  const pdf = await readPdf(lease)
  assert.match(pdf.text, /ouagadougou clause/)
  assert.match(pdf.text, /second page/)
  assert.equal(pdf.title, 'Lease agreement')
  assert.equal(pdf.pages, 2)
})

test('a PDF with no title answers null for it', async () => {
  const pdf = await readPdf(file(pdfBytes({ pages: ['untitled'] })))
  assert.equal(pdf.title, null)
})

test('only the first pages are read, and the text is cut at its limit', async () => {
  const first = await readPdf(lease, { limits: { pages: 1 } })
  assert.match(first.text, /ouagadougou/)
  assert.doesNotMatch(first.text, /second page/)
  assert.equal(first.pages, 2)
  const cut = await readPdf(lease, { limits: { chars: 5 } })
  assert.equal(cut.text.length, 5)
})

test('a reader that runs past its deadline is killed and the job fails', async () => {
  const pidFile = file('')
  const start = Date.now()
  await assert.rejects(readPdf(pidFile, { child: fixture('hang'), limits: { deadlineMs: 200 } }), unreadable('timeout'))
  assert.ok(Date.now() - start < 1_000, 'within a second')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'no child left')
})

test('a reader that runs out of memory dies alone', async () => {
  await assert.rejects(readPdf(lease, { child: fixture('hog'), limits: { heapMb: 32 } }), unreadable('memory'))
  assert.equal((await readPdf(lease)).pages, 2, 'and this process still answers')
})

test('a file that is not a PDF is reported broken, not thrown raw', async () => {
  await assert.rejects(readPdf(file('just some words')), unreadable('broken'))
  await assert.rejects(readPdf(join(dir, 'missing.pdf')), unreadable('broken'))
})

test('the child never sees the server’s environment', async () => {
  process.env.KOTHAI_TEST_SECRET = 'hunter2'
  try {
    const { text } = await readPdf(lease, { child: fixture('env') })
    // macOS adds __CF_USER_TEXT_ENCODING to every process it starts.
    assert.deepEqual(
      text.split(',').filter(k => k !== '__CF_USER_TEXT_ENCODING'),
      ['PATH'],
    )
  } finally {
    delete process.env.KOTHAI_TEST_SECRET
  }
})
