// The child half of readPdf (pdf.ts): reads one PDF, answers once, exits.
import { readFile } from 'node:fs/promises'
import { getDocumentProxy, getMeta } from 'unpdf'
import { clip } from '../ai/prompts.ts'

const [path, json] = process.argv.slice(2)
const limits: { pages: number; chars: number } = JSON.parse(json)

// Copied from unpdf's normalizeMergedText, which it does not export: collapse
// runs of spaces but keep line breaks, and at most one blank line. Form feeds are
// kept as well: they part the pages, and collapsed to a space a citation could
// no longer tell which page to open.
const normalize = (s: string) =>
  s
    .replace(/[^\S\n\f]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')

// Page by page, not unpdf's extractText: that holds every page's text and
// pdf.js keeps each page's parsed state, so a review's ordinary 1.6 MB,
// 2,000-page text PDF was killed for memory at 418 MB. Each page is cleaned up
// once read, and reading stops once there is text enough.
async function read() {
  const buf = await readFile(path)
  // A view, not a copy: the file is held once. (No isEvalSupported: pdf.js 6
  // dropped the option along with every eval and `new Function` it had.)
  const pdf = await getDocumentProxy(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
  const { info } = await getMeta(pdf)
  const texts: string[] = []
  let length = 0
  for (let i = 1; i <= Math.min(pdf.numPages, limits.pages) && length < limits.chars; i++) {
    const page = await pdf.getPage(i)
    const { items } = await page.getTextContent()
    const text = items.map(item => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
    page.cleanup()
    // One of the page's own would count as the start of another page. pdf.js
    // reads it as a space today; the page count does not rest on that.
    texts.push(text.replaceAll('\f', ''))
    length += normalize(text).length + 1
  }
  const pages = pdf.numPages
  await pdf.loadingTask.destroy()
  // clip, not slice: a cut through an emoji left half of it, and the embedder
  // refuses a passage holding half a character.
  const text = clip(normalize(texts.join('\f')), limits.chars)
  return { ok: true, title: info.Title || null, text, pages }
}

// A server killed outright (SIGKILL) never runs the exit handler that kills
// this reader, and outside Docker nothing else would: its channel closing is
// the sign it has gone. SIGKILL, not process.exit: exit waits on libuv's
// threads, and its test's reader, stuck reading a FIFO, never left.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'))

read().then(
  answer => process.send?.(answer, () => process.exit(0)),
  (e: unknown) => {
    const reason = e instanceof Error && e.name === 'PasswordException' ? 'password' : 'broken'
    // pdf.js's own words, for the server's log: a broken PDF left no trace of why.
    const detail = e instanceof Error ? e.message : String(e)
    process.send?.({ ok: false, reason, detail }, () => process.exit(0))
  },
)
