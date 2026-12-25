// How a find reads on a card, the same on the web and the phone.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Found } from '@kothai/api'
import { aboutFind, findsByKind, findsLine, linkOf, mapsUrl } from '@kothai/api/found'

let n = 0
const find = (kind: Found['kind'], name: string, more: Partial<Found> = {}): Found => ({
  id: ++n,
  kind,
  name,
  city: null,
  details: {},
  ...more,
})

test('finds are headed by kind with a count, in the order the post gives them', () => {
  const finds = [find('recipe', 'Nabidh'), find('place', 'Al Baik'), find('place', 'Quba Mosque')]
  assert.deepEqual(
    findsByKind(finds).map(g => [g.title, g.finds.map(f => f.name)]),
    [
      ['1 recipe', ['Nabidh']],
      ['2 places', ['Al Baik', 'Quba Mosque']],
    ],
  )
  assert.equal(findsLine(finds), '1 recipe · 2 places')
  // An older server sends none.
  assert.equal(findsLine(undefined), '')
})

test('a line says what a find is, each thing once', () => {
  const baik = find('place', 'Al Baik', { city: 'Madinah', details: { what: 'fast food', area: 'Quba' } })
  assert.equal(aboutFind(baik), 'fast food · Quba · Madinah')
  const same = find('place', 'X', { city: 'Singapore', details: { area: 'Singapore', country: 'Singapore' } })
  assert.equal(aboutFind(same), 'Singapore')
  const ride = find('place', 'Cobden', { details: { region: 'Victoria', country: 'Australia' } })
  assert.equal(aboutFind(ride), 'Victoria')
  // A country only where nothing nearer is known.
  assert.equal(aboutFind(find('place', 'Alhambra', { details: { country: 'Spain' } })), 'Spain')
  assert.equal(aboutFind(find('place', 'Y', { city: 'Paris', details: { country: 'France' } })), 'Paris')
  assert.equal(aboutFind(find('book', 'Grumpy Monkey', { details: { author: 'Suzanne Lang' } })), 'Suzanne Lang')
  assert.equal(aboutFind(find('film', 'Heat', { details: { year: '1995', director: 'Mann' } })), '1995 · Mann')
  assert.equal(aboutFind(find('product', 'Pan', { details: { brand: 'Lodge', what: 'skillet' } })), 'Lodge · skillet')
  assert.equal(aboutFind(find('recipe', 'Nabidh', { details: { steps: ['Soak'] } })), '')
})

test('a film opens on its own IMDb page, or a search there', () => {
  const known = find('film', 'Fences', { details: { year: '2016', rating: '7.2', imdb: 'tt2671706' } })
  assert.deepEqual(
    [aboutFind(known), Object.values(linkOf(known))],
    ['2016 · IMDb 7.2', ['https://www.imdb.com/title/tt2671706/', 'IMDb']],
  )
  assert.equal(
    linkOf(find('film', 'Tom & Jerry', { details: { year: '2021' } })).url,
    'https://www.imdb.com/find/?q=Tom+%26+Jerry+2021',
  )
})

test('a place opens in Google Maps by what is known of it', () => {
  const url = new URL(
    mapsUrl(find('place', 'Café & Co', { city: 'Shanghai', details: { area: "Jing'an", country: 'China' } })),
  )
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/search/')
  assert.equal(url.searchParams.get('api'), '1')
  assert.equal(url.searchParams.get('query'), "Café & Co, Jing'an, Shanghai, China")
  const ride = { what: 'miniature train ride', region: 'Victoria', country: 'Australia' }
  assert.equal(
    new URL(mapsUrl(find('place', 'Cobden', { details: ride }))).searchParams.get('query'),
    'Cobden miniature train ride, Victoria, Australia',
  )
})

test('a link opens the address the post showed, and otherwise a search for its name', () => {
  const at = linkOf(find('link', 'Picks', { details: { url: 'https://www.github.com/a/b', what: 'a list' } }))
  assert.deepEqual(at, { url: 'https://www.github.com/a/b', host: 'github.com' })
  const search = linkOf(find('link', 'Passbolt', { details: { what: 'password manager for teams' } }))
  assert.equal(search.host, null)
  assert.equal(new URL(search.url).searchParams.get('q'), 'Passbolt password manager for teams')
  assert.equal(linkOf(find('link', 'Bad', { details: { url: 'javascript:alert(1)' } })).host, null)
  assert.equal(findsLine([find('link', 'A'), find('link', 'B')]), '2 links')
})
