// The PDF reader: what it reads, and the limits on a child that reads it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, fork } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { PdfUnreadable, readPdf } from '../../../apps/server/lib/pdf.ts'
import { pdfBytes } from '../../helpers/pdf.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-pdf-'))
let n = 0
function file(bytes: Buffer | string) {
  const path = join(dir, `${++n}.pdf`)
  writeFileSync(path, bytes)
  return path
}
const fixture = (name: string) => fileURLToPath(new URL(`../../fixtures/pdf-child-${name}.ts`, import.meta.url))
const lease = file(pdfBytes({ title: 'Lease agreement', pages: ['ouagadougou clause', 'second page'] }))
// Waits up to 2 s for a process to be gone.
async function gone(pid: number) {
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    await new Promise(r => setTimeout(r, 50))
  }
  assert.fail(`process ${pid} is still running`)
}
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

// Half an emoji left by the cut makes the embedder refuse the last passage.
test('the cut never splits a character in two', async () => {
  const smiles = file(pdfBytes({ pages: ['AAAA'], aReadsAs: '😀' }))
  assert.equal((await readPdf(smiles)).text, '😀😀😀😀')
  const cut = await readPdf(smiles, { limits: { chars: 3 } })
  assert.equal(cut.text, '😀')
})

// A review's ordinary 2,000-page text PDF was killed for memory at 418 MB:
// every page's text and parsed state were held until the end.
test('a long, dense PDF is read in a reader with little memory', async () => {
  const line = (p: number, l: number) => `page ${p} line ${l} the quick brown fox jumps over the lazy dog`
  const page = (p: number) => Array.from({ length: 90 }, (_, l) => line(p, l)).join('\n')
  const long = file(pdfBytes({ pages: Array.from({ length: 1_000 }, (_, p) => page(p)) }))
  const pdf = await readPdf(long, { limits: { chars: 100_000, rssMb: 200 } })
  assert.equal(pdf.text.length, 100_000)
  assert.match(pdf.text, /^page 0 line 0 the quick brown fox/)
  assert.equal(pdf.pages, 1_000)
})

test('a reader that runs past its deadline is killed and the job fails', async () => {
  const pidFile = file('')
  const start = Date.now()
  await assert.rejects(
    readPdf(pidFile, { child: fixture('hang'), limits: { deadlineMs: 1_000 } }),
    unreadable('timeout'),
  )
  assert.ok(Date.now() - start < 3_000, 'soon after the deadline')
  // A child killed before it wrote its pid leaves 0, and kill(0) signals this
  // whole process group and succeeds: a false 'child left behind'.
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(pid > 0, 'the child started')
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'no child left')
})

// Outside Docker nothing reaps a reader whose server has gone: it would read
// on, holding its memory, with no one to answer.
test('a reader dies with the server that started it', async () => {
  const pidFile = file('')
  const server = [
    `import { readPdf } from ${JSON.stringify(new URL('../../../apps/server/lib/pdf.ts', import.meta.url).href)}`,
    `import { readFileSync } from 'node:fs'`,
    `readPdf(${JSON.stringify(pidFile)}, { child: ${JSON.stringify(fixture('hang'))} }).catch(() => {})`,
    `setInterval(() => { if (readFileSync(${JSON.stringify(pidFile)}, 'utf8')) process.exit(0) }, 20)`,
  ].join('\n')
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', server])
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(pid > 0, 'the reader started')
  try {
    await gone(pid)
  } finally {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
})

// The other half: a reader whose server died without its exit handler running
// (a SIGKILL) sees its IPC channel close, and stops.
test('a reader stops when its channel to the server closes', async () => {
  const fifo = join(dir, 'never-written')
  execFileSync('mkfifo', [fifo])
  // Reading a FIFO no one writes to blocks: a reader stuck mid-read.
  const reader = fork(fileURLToPath(new URL('../../../apps/server/lib/pdf-child.ts', import.meta.url)), [
    fifo,
    JSON.stringify({ pages: 1, chars: 1 }),
  ])
  try {
    await new Promise(r => setTimeout(r, 300))
    reader.disconnect()
    await gone(reader.pid ?? 0)
  } finally {
    reader.kill('SIGKILL')
  }
})

test('a reader that runs out of memory dies alone', async () => {
  await assert.rejects(readPdf(lease, { child: fixture('hog'), limits: { heapMb: 32 } }), unreadable('memory'))
  assert.equal((await readPdf(lease)).pages, 2, 'and this process still answers')
})

// pdf.js decodes streams into buffers the heap cap does not count: a review
// found a 760 KB file whose page inflates to 800 MB read fine at 1.7 GB.
test('a reader whose memory outgrows its cap off the heap is killed', async () => {
  const bomb = file(pdfBytes({ pages: ['boom'], inflatesTo: 200_000_000 }))
  await assert.rejects(readPdf(bomb, { limits: { rssMb: 160 } }), unreadable('memory'))
})

// The runtime image has no ps; a /proc that cannot be read left the cap off
// in silence. A reader whose memory cannot be checked is stopped.
test('a reader whose memory cannot be checked is stopped, not left uncapped', async () => {
  const unread = [async () => Number.NaN, async () => Promise.reject(new Error('no /proc'))]
  for (const residentMb of unread) {
    const start = Date.now()
    await assert.rejects(
      readPdf(file(''), { child: fixture('hang'), limits: { deadlineMs: 10_000 }, residentMb }),
      unreadable('broken'),
    )
    assert.ok(Date.now() - start < 3_000, 'long before the deadline')
  }
})

test('a file that is not a PDF is reported broken, not thrown raw', async () => {
  await assert.rejects(readPdf(file('just some words')), unreadable('broken'))
  await assert.rejects(readPdf(join(dir, 'missing.pdf')), unreadable('broken'))
})

// A broken PDF left no trace of why: pdf.js's own words go to the log.
test('why a PDF is broken is logged for the server, not shown', async t => {
  const logged = t.mock.method(console, 'error', () => {}).mock
  const broken = file('just some words')
  await assert.rejects(readPdf(broken), (e: unknown) => unreadable('broken')(e) && !/Invalid PDF/.test(String(e)))
  const line = logged.calls.map(c => c.arguments.join(' ')).join('\n')
  assert.match(line, /\[pdf\]/)
  assert.match(line, /Invalid PDF structure/)
})

test('an answer not shaped like one is broken, not passed on', async () => {
  await assert.rejects(readPdf(lease, { child: fixture('odd') }), unreadable('broken'))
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
