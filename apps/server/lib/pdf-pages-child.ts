// The child half of drawPages (pdf.ts): draws some of a PDF's pages from the
// pictures on them, a JPEG each, and exits.
import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import sharp, { type OverlayOptions } from 'sharp'
import { extractImages, getDocumentProxy } from 'unpdf'

const [path, dir, json] = process.argv.slice(2)
const pages: number[] = JSON.parse(json)

// The longer side. Smaller, the small print of a scanned A4 page could not be read.
const EDGE = 1568
// Less of a page than this is a logo or a rule.
const LEAST = 0.05

// From the pictures alone, each where the page puts it, over white: that is all
// a scan is. pdf.js draws the rest too, but only with a canvas, a package of its own.
async function draw(pdf: Awaited<ReturnType<typeof getDocumentProxy>>, n: number) {
  const page = await pdf.getPage(n)
  const [left, bottom, right, top] = page.view
  const scale = EDGE / Math.max(right - left, top - bottom)
  const width = Math.round((right - left) * scale)
  const height = Math.round((top - bottom) * scale)
  const layers: OverlayOptions[] = []
  let covered = 0
  for (const image of await extractImages(pdf, n)) {
    const { x, y, width: across, height: up } = image.bounds
    // Cut to the page: sharp refuses a layer larger than what it is laid on, and
    // a scan often runs a little over its page's edge.
    const box = {
      left: Math.max(0, Math.round((x - left) * scale)),
      top: Math.max(0, Math.round((top - y - up) * scale)),
      right: Math.min(width, Math.round((x + across - left) * scale)),
      bottom: Math.min(height, Math.round((top - y) * scale)),
    }
    const w = box.right - box.left
    const h = box.bottom - box.top
    if (w < 1 || h < 1) continue
    covered += (w * h) / (width * height)
    const input = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
      .resize(w, h, { fit: 'fill' })
      .png({ compressionLevel: 1 })
      .toBuffer()
    layers.push({ input, left: box.left, top: box.top })
  }
  page.cleanup()
  if (covered < LEAST) return
  const flat = await sharp({ create: { width, height, channels: 3, background: '#fff' } })
    .composite(layers)
    .png({ compressionLevel: 1 })
    .toBuffer()
  // Under another name until it is whole: this process can be killed at any moment.
  const file = join(dir, `${n}.jpg`)
  await sharp(flat).rotate(page.rotate).jpeg({ quality: 82 }).toFile(`${file}.tmp`)
  await rename(`${file}.tmp`, file)
}

// As pdf-child.ts: a server killed outright leaves nobody else to end this.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'))

async function run() {
  const buf = await readFile(path)
  const pdf = await getDocumentProxy(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
  for (const n of pages) await draw(pdf, n)
}
run().then(
  () => process.send?.({ ok: true }, () => process.exit(0)),
  (e: unknown) => process.send?.({ ok: false, detail: String(e) }, () => process.exit(0)),
)
