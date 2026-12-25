// The child half of episodeInFeed (links/podcast.ts): finds one episode in a
// show's RSS feed, answers once, exits.
//
// It looks for the few tags it needs with indexOf and builds no tree: a ten-year
// daily show's feed is 10 MB, and parsed whole it passed the memory cap.
import { canonicalUrl } from '../links/canonical.ts'
import { decodeEntities, notesText } from '../links/entities.ts'

function* items(xml: string): Generator<string> {
  for (let at = xml.indexOf('<item'); at !== -1; at = xml.indexOf('<item', at)) {
    const end = xml.indexOf('</item>', at)
    if (end === -1) return
    yield xml.slice(at, end)
    at = end
  }
}

// What a tag holds, its CDATA wrapper off, still encoded as the feed had it.
function field(item: string, name: string): string {
  const open = item.indexOf(`<${name}`)
  const from = open === -1 ? -1 : item.indexOf('>', open) + 1
  const to = from > 0 ? item.indexOf(`</${name}>`, from) : -1
  return to === -1
    ? ''
    : item
        .slice(from, to)
        .trim()
        .replace(/^<!\[CDATA\[/, '')
        .replace(/\]\]>$/, '')
        .trim()
}
const words = (item: string, name: string) => decodeEntities(field(item, name).slice(0, 1_000))

// The same title however it is typed: no case, accents, punctuation or spaces.
const fold = (title: string): string =>
  title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
// "mobman 2 – Darknet Diaries" without the site, "150: mobman 2" without the number.
const unsigned = (title: string): string => title.replace(/\s+[-–—|·]\s+(?:(?!\s[-–—|·]\s).)*$/, '')
const unnumbered = (title: string): string => title.replace(/^\s*(?:ep(?:isode)?\.?\s*)?#?\d+\s*[:.|–—-]\s*/i, '')

function audioOf(item: string): string | null {
  for (let at = item.indexOf('<enclosure'); at !== -1; at = item.indexOf('<enclosure', at + 1)) {
    const tag = item.slice(at, at + 4_000).split('>')[0]
    const url = decodeEntities(/\surl\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '')
    if (/^https?:\/\//i.test(url) && /\stype\s*=\s*["']audio\//i.test(tag)) return url
  }
  return null
}

function secondsOf(item: string): number | null {
  const said = field(item, 'itunes:duration')
  if (!/^\d+(:\d{1,2}){0,2}$/.test(said)) return null
  return said.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) || null
}

function find(xml: string, title: string | null, url: string) {
  const episodes = [...items(xml)].filter(audioOf)
  const page = canonicalUrl(url)
  const linked = episodes.filter(e => {
    const link = words(e, 'link')
    return URL.canParse(link) && canonicalUrl(link) === page
  })
  if (linked.length === 1) return linked[0]
  // The most exact way of comparing that finds any. Two found is no answer.
  const ways: [string, (t: string) => string][] = title
    ? [
        [title, t => t],
        [unsigned(title), t => t],
        [unnumbered(title), unnumbered],
        [unnumbered(unsigned(title)), unnumbered],
      ]
    : []
  for (const [want, way] of ways) {
    const wanted = fold(want)
    const same = wanted ? episodes.filter(e => fold(way(words(e, 'title'))) === wanted) : []
    if (same.length) return same.length === 1 ? same[0] : null
  }
  return null
}

process.once('message', (m: { xml: string; title: string | null; url: string }) => {
  const item = find(m.xml, m.title, m.url)
  const notes = item && notesText(decodeEntities(field(item, 'description') || field(item, 'itunes:summary')))
  process.send?.(item ? { url: audioOf(item), seconds: secondsOf(item), notes } : {}, () => process.exit(0))
})
