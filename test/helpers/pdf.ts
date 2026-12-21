// Small text PDFs for tests: one line of Helvetica per page, an /Info title,
// and a real xref table so pdf.js reads them without falling back to repair.

const literal = (s: string) => s.replace(/[\\()]/g, c => `\\${c}`)

export function pdfBytes(o: { title?: string; pages: string[] }): Buffer {
  const objects: string[] = []
  const add = (body: string) => objects.push(body)
  const pageIds = o.pages.map((_, i) => 5 + i * 2)
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${o.pages.length} >>`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  add(o.title === undefined ? '<< >>' : `<< /Title (${literal(o.title)}) >>`)
  for (const [i, line] of o.pages.entries()) {
    const stream = `BT /F1 12 Tf 72 720 Td (${literal(line)}) Tj ET`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
    )
    add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out, 'latin1')
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
