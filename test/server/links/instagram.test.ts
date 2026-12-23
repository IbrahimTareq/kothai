import test from 'node:test'
import assert from 'node:assert/strict'
import {
  instagramEmbedUrl,
  nextIgFetchDelay,
  parseInstagramCarousel,
  unescapeEmbedUrl,
} from '../../../apps/server/links/instagram.ts'

test('instagramEmbedUrl: builds the /embed/captioned/ url (the variant that emits the Caption block) regardless of trailing slash or query string', () => {
  assert.equal(
    instagramEmbedUrl('https://www.instagram.com/p/ABC/'),
    'https://www.instagram.com/p/ABC/embed/captioned/',
  )
  assert.equal(instagramEmbedUrl('https://www.instagram.com/p/ABC'), 'https://www.instagram.com/p/ABC/embed/captioned/')
  assert.equal(
    instagramEmbedUrl('https://www.instagram.com/p/ABC/?igsh=xyz'),
    'https://www.instagram.com/p/ABC/embed/captioned/',
  ) // the naive `url.replace(/\/?$/, '/') + 'embed/'` produces `.../?igsh=xyz/embed/`, which 404s
})

test('instagramEmbedUrl: does not double up when the input is already an embed link', () => {
  assert.equal(
    instagramEmbedUrl('https://www.instagram.com/p/ABC/embed/'),
    'https://www.instagram.com/p/ABC/embed/captioned/',
  )
  assert.equal(
    instagramEmbedUrl('https://www.instagram.com/p/ABC/embed/captioned/'),
    'https://www.instagram.com/p/ABC/embed/captioned/',
  )
})

test('instagramEmbedUrl: returns null for non-URL input rather than throwing (exported, may see arbitrary strings)', () => {
  assert.equal(instagramEmbedUrl('not a url'), null)
})

test('instagramEmbedUrl: a shortcode that happens to end in "embed" is not mistaken for an /embed/ path segment', () => {
  // A naive `.replace(/embed\/(captioned\/)?$/, '')` (no leading `/` anchor)
  // would chop "embed/" out of the middle of "Cxyzembed/", corrupting the
  // shortcode into "Cxyz" and 404ing silently.
  assert.equal(
    instagramEmbedUrl('https://www.instagram.com/p/Cxyzembed/'),
    'https://www.instagram.com/p/Cxyzembed/embed/captioned/',
  )
})

test('nextIgFetchDelay: the first Instagram fetch of a session never waits', () => {
  assert.equal(nextIgFetchDelay(Date.now(), 0, 0), 0)
})

test('nextIgFetchDelay: waits out the remainder of the throttle window', () => {
  assert.equal(nextIgFetchDelay(1000, 1000, 0), 2500)
  assert.equal(nextIgFetchDelay(3000, 1000, 0), 500)
  assert.equal(nextIgFetchDelay(3600, 1000, 0), 0) // window already elapsed
})

// ---- carousel (sidecar) slides -------------------------------------------
// The embed page carries the sidecar JSON double-escaped: it is a JSON string
// nested inside another JSON string inside the HTML, so a slide URL appears as
// display_url\":\"https:\\\/\\\/host\/path. These fixtures reproduce that exact
// escaping rather than a cleaned-up version of it.
const slide = (n: number) => `display_url\\":\\"https:\\\\\\/\\\\\\/cdn.example.com\\\\\\/s${n}.jpg?a=1\\u00253D\\"`

test('unescapeEmbedUrl: undoes the double escaping, \\u0025 before the slashes', () => {
  assert.equal(
    unescapeEmbedUrl('https:\\\\\\/\\\\\\/cdn.example.com\\\\\\/s1.jpg?a=1\\u00253D'),
    'https://cdn.example.com/s1.jpg?a=1%3D',
  )
})

test('parseInstagramCarousel: returns sidecar slide urls in post order', () => {
  const html = `x edge_sidecar_to_children\\":{\\"edges\\":[{\\"node\\":{${slide(1)}}},{\\"node\\":{${slide(2)}}}]}`
  assert.deepEqual(parseInstagramCarousel(html), [
    'https://cdn.example.com/s1.jpg?a=1%3D',
    'https://cdn.example.com/s2.jpg?a=1%3D',
  ])
})

test('parseInstagramCarousel: a single-image post has no sidecar, so no deck', () => {
  const html = `<html><img class="EmbeddedMediaImage" src="https://cdn.example.com/only.jpg"></html>`
  assert.deepEqual(parseInstagramCarousel(html), [])
})

test('parseInstagramCarousel: ignores the cover display_url that precedes the sidecar', () => {
  // The top-level media node carries its own display_url before the sidecar
  // key. Anchoring past that key is what keeps the cover out of the deck.
  const html = `${slide(9)} ... edge_sidecar_to_children ${slide(1)} ${slide(2)}`
  assert.deepEqual(parseInstagramCarousel(html), [
    'https://cdn.example.com/s1.jpg?a=1%3D',
    'https://cdn.example.com/s2.jpg?a=1%3D',
  ])
})

test('parseInstagramCarousel: de-dupes a slide url repeated by the surrounding json', () => {
  const html = `edge_sidecar_to_children ${slide(1)} ${slide(1)} ${slide(2)}`
  assert.equal(parseInstagramCarousel(html).length, 2)
})

test('parseInstagramCarousel: caps a runaway deck at 20 slides', () => {
  const html = `edge_sidecar_to_children ${Array.from({ length: 40 }, (_, i) => slide(i)).join(' ')}`
  assert.equal(parseInstagramCarousel(html).length, 20)
})

test('parseInstagramCarousel: drops non-http slide urls', () => {
  const html = `edge_sidecar_to_children display_url\\":\\"data:image/png;base64,AAAA\\" ${slide(1)}`
  assert.deepEqual(parseInstagramCarousel(html), ['https://cdn.example.com/s1.jpg?a=1%3D'])
})
