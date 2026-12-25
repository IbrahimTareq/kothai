// Small text PDFs for tests: Helvetica text, one line per `\n` in a page, an /Info title,
// and a real xref table so pdf.js reads them without falling back to repair.
// `inflatesTo` FlateDecodes each page's content stream, padded with spaces to
// that many bytes: a small file that pdf.js decodes into a huge buffer.
// `picture`, a JPEG, fills every page that has no text: a scan. `open` lays it there
// twice, side by side on a wide page: a book laid open.
// `aReadsAs` gives the font a ToUnicode map under which every A is read as
// that character, so a test can put text outside latin1 into a PDF.
import { deflateSync } from 'node:zlib'

const literal = (s: string) => s.replace(/[\\()]/g, c => `\\${c}`)

export function pdfBytes(o: {
  title?: string
  pages: string[]
  inflatesTo?: number
  aReadsAs?: string
  picture?: Buffer
  open?: boolean
}): Buffer {
  const objects: Buffer[] = []
  const add = (body: string | Buffer) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'))
  const pageIds = o.pages.map((_, i) => 5 + i * 2)
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${o.pages.length} >>`)
  const cmapId = 5 + o.pages.length * 2
  const pictureId = cmapId + (o.aReadsAs ? 1 : 0)
  add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica${o.aReadsAs ? ` /ToUnicode ${cmapId} 0 R` : ''} >>`)
  add(o.title === undefined ? '<< >>' : `<< /Title (${literal(o.title)}) >>`)
  for (const [i, text] of o.pages.entries()) {
    const lines = text.split('\n').map(l => `(${literal(l)}) Tj`)
    const scan = o.picture && !text
    const stream = scan
      ? o.open
        ? 'q 300 0 0 390 0 5 cm /P Do Q q 300 0 0 390 312 5 cm /P Do Q'
        : 'q 612 0 0 792 0 0 cm /P Do Q'
      : `BT /F1 12 Tf 14 TL 72 720 Td ${lines.join(' T* ')} ET`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${scan && o.open ? 400 : 792}] /Resources << /Font << /F1 3 0 R >>${scan ? ` /XObject << /P ${pictureId} 0 R >>` : ''} >> /Contents ${pageIds[i] + 1} 0 R >>`,
    )
    if (o.inflatesTo === undefined) {
      add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
      continue
    }
    const raw = Buffer.alloc(o.inflatesTo, ' ')
    raw.write(stream, 'latin1')
    const z = deflateSync(raw)
    add(
      Buffer.concat([
        Buffer.from(`<< /Length ${z.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
        z,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    )
  }
  if (o.aReadsAs) {
    const utf16 = Buffer.from(o.aReadsAs, 'utf16le').swap16().toString('hex')
    const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /A def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <41> <${utf16}> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`
    add(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`)
  }
  if (o.picture)
    add(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width 200 /Height 260 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${o.picture.length} >>\nstream\n`,
          'latin1',
        ),
        o.picture,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    )
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')]
  let at = parts[0].length
  const offsets = objects.map((body, i) => {
    const start = at
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')])
    parts.push(obj)
    at += obj.length
    return start
  })
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) tail += `${String(offset).padStart(10, '0')} 00000 n \n`
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${at}\n%%EOF\n`
  return Buffer.concat([...parts, Buffer.from(tail, 'latin1')])
}
