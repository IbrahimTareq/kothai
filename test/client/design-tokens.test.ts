// Contrast and theme-parity guard for the design tokens.
//
// The four bugs the design-system sweep uncovered all shared one shape: a value
// that was fine in the theme it was authored against and broken in the other,
// in a state nobody happened to be looking at.
//
//   - .send-btn:hover hardcoded near-white, so it vanished on a white page
//   - three Spaces popovers used a panel at ~3% alpha and were see-through
//   - --danger was a hover-tuned red that failed AA as body text on light
//   - --ok drove the "copied" confirmation as mint-on-white at 1.5:1
//
// None of those are caught by the token linter (the values were tokens, or were
// hardcoded in ways the linter now catches) and none would be caught by a unit
// test of behaviour. They are contrast and opacity facts about resolved colour,
// which is exactly what this file pins — in both themes, without a browser, so
// the answer is identical on a laptop and in CI.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadThemes, resolve, pairContrast, contrast } from '../../scripts/token-colors.ts'

const TOKENS = fileURLToPath(new URL('../../apps/web/styles/foundation/tokens.css', import.meta.url))
const { dark, light } = loadThemes(TOKENS)
const THEMES: [string, Record<string, string>][] = [
  ['dark', dark],
  ['light', light],
]

// WCAG 2.1: 4.5:1 for body text, 3:1 for large text and UI components.
const AA_TEXT = 4.5
const AA_LARGE = 3

// Anything that can carry a sentence must clear AA as body text in both themes.
const BODY_TEXT: [string, string][] = [
  ['--ink', '--bg'],
  ['--ink', '--bg-raise'],
  ['--ink-dim', '--bg'],
  ['--ink-dim', '--bg-raise'],
  // Labels, counts, dates and placeholders are --ink-mute, and people read
  // them. It had a 3:1 floor, as "secondary copy", while carrying all of that
  // at 3.77:1 dark and 3.16:1 light (technical audit, 2026-10-11). Placeholders
  // sit in fields, on --panel-3.
  ['--ink-mute', '--bg'],
  ['--ink-mute', '--bg-raise'],
  ['--ink-mute', '--panel-3'],
  ['--danger', '--bg'],
  ['--danger', '--bg-raise'],
  ['--warn', '--bg'],
  ['--ok', '--bg'],
  ['--on-accent', '--accent'],
]

for (const [themeName, theme] of THEMES) {
  test(`${themeName}: body-text tokens clear WCAG AA`, () => {
    for (const [fg, bg] of BODY_TEXT) {
      const r = pairContrast(fg, bg, theme)
      assert.ok(r !== null, `${fg} on ${bg} did not resolve in ${themeName}`)
      assert.ok(r >= AA_TEXT, `${fg} on ${bg} is ${r!.toFixed(2)}:1 in ${themeName}, below AA ${AA_TEXT}:1`)
    }
  })

  // --ink-faint is decorative only: disabled states, borders, and a glyph whose
  // control is named some other way. No text people need to read. This floor
  // stops it drifting further down rather than claiming it passes AA.
  test(`${themeName}: de-emphasised ink stays above its floor`, () => {
    const faint = pairContrast('--ink-faint', '--bg', theme)!
    assert.ok(
      faint >= 2.5,
      `--ink-faint is ${faint.toFixed(2)}:1 in ${themeName} — decorative only, but this is too low`,
    )
  })

  // An empty field is its outline and nothing else, so the outline is a control's
  // edge: --line drew it at 1.35:1 (Hallmark audit, 2026-12-24).
  test(`${themeName}: a field's outline is visible on both surfaces`, () => {
    for (const bg of ['--bg', '--bg-raise']) {
      const r = pairContrast('--line-field', bg, theme)!
      assert.ok(r >= AA_LARGE, `--line-field on ${bg} is ${r.toFixed(2)}:1 in ${themeName}, below ${AA_LARGE}:1`)
    }
  })

  // A field's only focus cue is its border turning --line-focus (a click must
  // not draw the ring), and so is the search underline's. At .28 / .26 it was
  // ~2.4:1, under the 3:1 a focus indicator needs (technical audit, 2026-10-11).
  test(`${themeName}: the focus border is visible against the page and inside a field`, () => {
    for (const bg of ['--bg', '--panel-3']) {
      const r = pairContrast('--line-focus', bg, theme)!
      assert.ok(r >= AA_LARGE, `--line-focus on ${bg} is ${r.toFixed(2)}:1 in ${themeName}, below ${AA_LARGE}:1`)
    }
  })

  test(`${themeName}: the page and everything that floats over it are opaque`, () => {
    // Three popovers once used a 3% panel and rendered see-through over content.
    for (const name of ['--bg', '--bg-raise']) {
      const surface = resolve(name, theme)
      assert.ok(surface, `${name} did not resolve in ${themeName}`)
      assert.ok(surface![3] >= 0.95, `${name} has alpha ${surface![3]} in ${themeName} — content will show through`)
    }
  })

  test(`${themeName}: accent hover stays visible against the page`, () => {
    // The send button's hover was hardcoded near-white with no light override,
    // so it disappeared against a white background.
    const hover = resolve('--accent-hover', theme)
    const bg = resolve('--bg', theme)
    assert.ok(hover && bg, `--accent-hover did not resolve in ${themeName}`)
    const r = contrast(hover!.slice(0, 3), bg!.slice(0, 3))
    assert.ok(
      r >= AA_LARGE,
      `--accent-hover is ${r.toFixed(2)}:1 against --bg in ${themeName} — the filled control vanishes`,
    )
  })
}

test('every colour token resolves in both themes', () => {
  // A token defined only in :root silently keeps its dark value on light. That
  // is right for structural values and wrong for colour — this catches the next
  // --warn/--ok, which were invisible on white for exactly this reason.
  for (const name of Object.keys(dark)) {
    if (!resolve(name, dark)) continue // not a colour token
    assert.ok(resolve(name, light), `${name} is a colour in :root but does not resolve under [data-theme="light"]`)
  }
})

// The type ladder had grown to twelve steps, seven of them between 9px and
// 16px: Ask read at 13px, the page default was 15px and Settings used 12 and
// 14, so three neighbouring body sizes sat on one screen and none of them
// looked chosen. Seven steps now, each a role (docs/design-system.md). A new
// size is a design decision; make it here, on purpose, not in a view.
test('the type ladder is the seven documented steps', () => {
  const src = readFileSync(TOKENS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const ladder = Object.fromEntries(
    [...src.matchAll(/(--text-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]),
  )
  assert.deepEqual(ladder, {
    '--text-2xs': '11px',
    '--text-xs': '13px',
    '--text-sm': '14px',
    '--text-md': '16px',
    '--text-xl': '22px',
    '--text-3xl': '32px',
    '--text-display-fluid': 'clamp(26px,3vw,36px)',
  })
})

// A highlight is the reader's own mark on a stranger's page: ink at low
// opacity, so it reads as a tint behind the words in either theme and never as
// a colour (rules 1 and 10 of docs/design-system.md).
test('--highlight is defined in both themes', () => {
  for (const [themeName, theme] of THEMES) {
    const c = resolve('--highlight', theme)
    assert.ok(c, `--highlight does not resolve in ${themeName}`)
    const [r, g, b, a] = c
    assert.ok(r === g && g === b, `--highlight has a hue in ${themeName}: ${theme['--highlight']}`)
    assert.ok(a > 0 && a <= 0.2, `--highlight is ${theme['--highlight']} in ${themeName}: not a soft tint`)
  }
  assert.notEqual(dark['--highlight'], light['--highlight'], 'light keeps the dark theme’s white tint')
})
