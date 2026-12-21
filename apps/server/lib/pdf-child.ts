// The child half of readPdf (pdf.ts): reads one PDF, answers once, exits.
import { readFile } from 'node:fs/promises'
import { extractText, getDocumentProxy, getMeta } from 'unpdf'

const [path, json] = process.argv.slice(2)
const limits: { pages: number; chars: number; maxImageSize: number } = JSON.parse(json)

async function read() {
  const buf = await readFile(path)
  const pdf = await getDocumentProxy(new Uint8Array(buf), { maxImageSize: limits.maxImageSize })
  const { info } = await getMeta(pdf)
  const first = Array.from({ length: Math.min(pdf.numPages, limits.pages) }, (_, i) => i + 1)
  const { totalPages, text } = await extractText(pdf, { mergePages: true, pages: first })
  await pdf.loadingTask.destroy()
  return { ok: true, title: info.Title || null, text: text.slice(0, limits.chars), pages: totalPages }
}

read().then(
  answer => process.send?.(answer, () => process.exit(0)),
  (e: unknown) => {
    const reason = e instanceof Error && e.name === 'PasswordException' ? 'password' : 'broken'
    process.send?.({ ok: false, reason }, () => process.exit(0))
  },
)
