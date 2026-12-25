// The child half of drawPages (pdf.ts): draws some of a PDF's pages from the
// pictures on them, and exits. `3.jpg` is page 3; `3-1.jpg` (and `3-2.jpg`, where two
// pages of a book face each other) is what there is to turn to on it.
import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import sharp, { type OverlayOptions, type Sharp } from 'sharp'
import { extractImages, getDocumentProxy } from 'unpdf'

const [path, dir, json] = process.argv.slice(2)
const pages: number[] = JSON.parse(json)

// The longer side. Smaller, the small print of a scanned A4 page could not be read.
const EDGE = 1568
// Less of a page than this is a logo or a rule.
const LEAST = 0.05

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

// Two pictures side by side, each most of the page high: a book laid open. Shown
// whole on a phone, its words were too small to read.
function facing(boxes: Box[], height: number): Box[] | null {
  const [a, b, more] = boxes
    .filter(x => (x.bottom - x.top) * 2 > height && x.right - x.left < x.bottom - x.top)
    .toSorted((x, y) => x.left - y.left)
  return b && !more && a.right <= b.left + EDGE / 50 ? [a, b] : null
}

// From the pictures alone, each where the page puts it, over white: that is all
// a scan is. pdf.js draws the rest too, but only with a canvas, a package of its own.
async function draw(pdf: Awaited<ReturnType<typeof getDocumentProxy>>, n: number) {
  const page = await pdf.getPage(n)
  const [left, bottom, right, top] = page.view
  const scale = EDGE / Math.max(right - left, top - bottom)
  const width = Math.round((right - left) * scale)
  const height = Math.round((top - bottom) * scale)
  const layers: OverlayOptions[] = []
  const boxes: Box[] = []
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
    boxes.push(box)
  }
  page.cleanup()
  if (covered < LEAST) return
  const flat = await sharp({ create: { width, height, channels: 3, background: '#fff' } })
    .composite(layers)
    .png({ compressionLevel: 1 })
    .toBuffer()
  const pair = page.rotate ? null : facing(boxes, height)
  const leaves = pair
    ? pair.map(b =>
        sharp(flat).extract({ left: b.left, top: b.top, width: b.right - b.left, height: b.bottom - b.top }),
      )
    : // Without its margin: a cover laid to one side of a slide was half white.
      [sharp(await sharp(flat).trim().toBuffer()).rotate(page.rotate)]
  for (const [i, leaf] of leaves.entries()) await save(leaf, `${n}-${i + 1}`)
  // Last: once it is there, so are its leaves.
  await save(sharp(flat).rotate(page.rotate), String(n))
}

// Under another name until it is whole: this process can be killed at any moment.
async function save(picture: Sharp, name: string) {
  const file = join(dir, `${name}.jpg`)
  await picture.jpeg({ quality: 82 }).toFile(`${file}.tmp`)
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
