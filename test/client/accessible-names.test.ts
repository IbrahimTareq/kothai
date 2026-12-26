// Names a screen reader gets for the app's own controls, found missing or wrong
// by the first technical audit (2026-10-11):
//   - Capture was named by its cross-fading label, both words always in the
//     DOM, so it read "Capture Added"; on a phone the label is display:none and
//     the app's primary action was announced as just "button". Its "Added"
//     confirmation was a fade, never announced.
//   - On a phone Everything's title was display:none, so the page had no
//     heading at all.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

test('the capture button has a fixed name, and announces "Added" in a live region', () => {
  const app = src('app/App.tsx')
  assert.match(app, /<button className=\{`fab[^>]*aria-label="Capture"/)
  assert.match(app, /writes\.say\('Added'\)/)
  assert.match(src('app/useItemWrites.tsx'), /className="sr-only" role="status">\s*\{spoken\}/)
})

test("on a phone Everything's title is hidden from sight, not from the accessibility tree", () => {
  const phone = src('styles/foundation/responsive.css')
  assert.doesNotMatch(phone, /\.gallery-view \.page-title[^{]*\{display:none/)
  assert.match(phone, /\.gallery-view \.page-title\{[^}]*clip-path:inset\(50%\)/)
})

// A board card and an Ask chat row were role="button" containers with real
// buttons inside them — nested interactive controls, which assistive tech
// flattens — and a card was named by its raw URL, tracking parameters and all.
// Each now opens through a link to its own address, beside its actions.
test('an item card opens through a link named by its title, beside its actions', () => {
  const cards = src('components/Cards.tsx')
  const card = cards.slice(cards.indexOf('export function ItemCard'))
  assert.doesNotMatch(card, /role=\{openable|role="button"/)
  assert.doesNotMatch(card, /title=\{item\.url/)
  assert.match(card, /<a\s+className="card-open"[^>]*href=\{/)
})

// Every tag chip in the item view was named "Remove tag", so a list of eight
// read as eight identical buttons.
test("a tag's remove chip names the tag", () => {
  assert.match(src('components/ItemTags.tsx'), /<Chip compact[^>]*removeLabel=\{`Remove tag \$\{t\}`\}/)
})

// Import and Restore hide their file input inside a <label class="btn">: Tab
// lands on the input, which is invisible, and the label drew no ring — so a
// keyboard user could not see they were on Restore, which overwrites data.
test("a file picker shows its hidden input's keyboard focus", () => {
  assert.match(
    readFileSync(new URL('../../apps/web/styles/views/settings.css', import.meta.url), 'utf8'),
    /\.import-pick:has\(input:focus-visible\)\s*\{[^}]*outline:\s*var\(--focus-ring\)/,
  )
})

// The link fills the card, so a ring drawn outside it lands outside the card,
// where a link tile's overflow:hidden clipped it away: Tab reached the card and
// showed nothing (seen in the browser, 2026-10-11). The card draws it instead.
test("a card's keyboard focus ring is drawn by the card, not clipped off its link", () => {
  const css = readFileSync(new URL('../../apps/web/styles/components/card.css', import.meta.url), 'utf8')
  assert.match(css, /\.item-card:has\(> \.card-open:focus-visible\)\{outline:var\(--focus-ring\)/)
})

test('a chat row opens through a link, beside its own menu', () => {
  const chats = src('components/Chats.tsx')
  assert.doesNotMatch(chats, /role="button"/)
  assert.match(chats, /<a\s+className="chat-open"[^>]*href=\{chatPath\(/)
})

// Once a space had a description it could only be edited by a click on the
// paragraph: nothing a keyboard could reach (WCAG 2.1.1; technical audit,
// 2026-10-12). It is a tab stop that opens the editor on Enter or Space.
test("a space's description can be edited from the keyboard", () => {
  const desc = src('components/SpaceDescription.tsx')
  const p = desc.match(/<p\s+className="coll-desc"[\s\S]*?<\/p>/)?.[0] ?? ''
  assert.match(p, /tabIndex=\{0\}/)
  assert.match(p, /role="button"/)
  assert.match(p, /onKeyDown=/)
})

// A tag pill looks exactly like a filter chip, and a tap anywhere on it
// removed the tag: an item's tags in the item view, a space's rule tags in its
// header (design critique, 2026-10-12). Only the × removes now; the pill is text.
test('only the × of a removable chip removes it', () => {
  const chip = src('ui/Chip.tsx')
  assert.match(chip, /<button[^>]*className="chip-x"[^>]*onClick=\{onRemove\}/)
  for (const view of ['views/Expanded.tsx', 'views/Space.tsx']) {
    const s = src(view)
    assert.doesNotMatch(s, /<Chip[^>]*removable[^>]*onClick=/, `${view} removes on a tap of the whole chip`)
    assert.match(s, /<Chip[^>]*onRemove=/)
  }
})

// A file saved while typed text kept the Capture box open closed nothing and
// said nothing, so it looked unsaved and was picked again.
test('a file saved beside typed text is confirmed in the box, and announced', () => {
  const capture = src('components/Capture.tsx')
  assert.match(capture, /setSaved\(input\.name\)/)
  assert.match(capture, /<div className="cap-saved" role="status">\s*Saved \{saved\}/)
})

// The phone's tab bar has no room for a fifth place, so the way to Declutter
// there is a button on Everything. Both are named by the word itself, with no
// count: a number would nag.
test('Declutter is reached by name from the rail, and from Everything on a phone', () => {
  const rail = src('components/Rail.tsx')
  const at = (label: string) => rail.indexOf(`label="${label}"`)
  assert.ok(at('Spaces') < at('Declutter') && at('Declutter') < at('Settings'))
  assert.match(rail, /TAB_NAV = \['all', 'core', 'spaces', 'settings'\]/)
  assert.match(src('views/Gallery.tsx'), /<Button\s+className="declutter-way"[\s\S]{0,200}>\s*Declutter\s*<\/Button>/)
  assert.match(src('styles/views/declutter.css'), /\.declutter-way\{display:none\}/)
  const phone = src('styles/foundation/responsive.css')
    .split('@media (max-width:640px)')[1]
    .split('@media (hover:none)')[0]
  assert.match(phone, /\.declutter-way\{display:inline-flex\}/)
  assert.match(phone, /\.rail-wide\{display:none\}/)
})
