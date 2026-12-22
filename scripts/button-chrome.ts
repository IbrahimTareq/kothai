/* button-chrome — find buttons built from scratch.
 *
 * .btn in components/primitives.css is the app's button. This finds rules that
 * rebuild one instead: a block declaring a pointer cursor AND padding AND a
 * border radius AND a font size is a button box, whatever it is called.
 *
 * Kept separate from lint-tokens.ts, and pure, so it can be unit-tested —
 * lint-tokens.ts runs its checks at import time and cannot be imported.
 *
 * Escape hatch: put `token-lint-ignore: <reason>` anywhere inside the rule.
 *
 * findBtnClass is the same guard one layer up, in markup: <Button> in
 * apps/web/ui/ is the only thing that may write the .btn class list.
 */

const COMMENT = /\/\*[\s\S]*?\*\//g

/** Rules that declare a complete button box. [{ selector, line }] */
export function findButtonChrome(css: string) {
  const found: { selector: string; line: number }[] = []
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    // The annotation may sit on the selector, inside the block, or trail the
    // closing brace, so test the whole rule plus the rest of its last line.
    const tail = css.slice(m.index + m[0].length).split('\n')[0]
    if ((m[0] + tail).includes('token-lint-ignore')) continue

    const body = m[2].replace(COMMENT, '')
    if (!/cursor\s*:\s*pointer/.test(body)) continue
    if (!/(?:^|[;\n])\s*padding(?:-[a-z]+)?\s*:/.test(body)) continue
    if (!/(?:^|[;\n])\s*border-radius\s*:/.test(body)) continue
    if (!/(?:^|[;\n])\s*font-size\s*:/.test(body)) continue

    const selector = m[1].replace(COMMENT, '').trim().replace(/\s+/g, ' ')
    if (!selector || selector.startsWith('@')) continue

    found.push({
      selector,
      line: css.slice(0, m.index + m[1].length - m[1].trimStart().length).split('\n').length,
    })
  }
  return found
}

// `btn` or `btn--x` as a whole class. The lookbehind is what lets `rail-btn`
// and `seg-btn${...}` through: they are their own components, not .btn.
const BTN_CLASS = /(?<![\w-])btn(?:--[a-z]+)?(?![\w-])/

/** Lines where a className attribute applies .btn by hand. */
export function findBtnClass(tsx: string) {
  const lines: number[] = []
  for (const m of tsx.matchAll(/className=(["'{])/g)) {
    const start = m.index + 'className='.length
    let end = start + 1
    if (m[1] === '{') {
      // balance braces: the value may hold a template literal with ${}
      for (let depth = 0; end <= tsx.length; end++) {
        if (tsx[end - 1] === '{') depth++
        else if (tsx[end - 1] === '}' && --depth === 0) break
      }
    } else {
      end = tsx.indexOf(m[1], start + 1) + 1
    }
    if (BTN_CLASS.test(tsx.slice(start, end))) lines.push(tsx.slice(0, m.index).split('\n').length)
  }
  return lines
}

// Comments are stripped first: prose explaining why something is not a
// <button> is not one. A comment must open after whitespace or `{`, so the
// `/*` in accept="image/*" and the `//` in a URL are left alone — the former
// once swallowed Core.tsx's attach button up to the next `*/`.
const COMMENTS = /(?<=^|[\s{])(?:\/\*[\s\S]*?\*\/|\/\/.*$)/gm

/** Raw <button> tags in a component — each one a box <Button> did not draw. */
export const countRawButtons = (tsx: string) => (tsx.replace(COMMENTS, '').match(/<button(?=[\s>/])/g) || []).length

/** Raw <input>, <textarea> and <select> tags — fields <Input> did not draw. */
export const countRawFields = (tsx: string) =>
  (tsx.replace(COMMENTS, '').match(/<(?:input|textarea|select)(?=[\s>/])/g) || []).length

/** Width and height declarations that fix a pixel size in a stylesheet. The
 *  lookbehind keeps border-width and --custom-width out; a px anywhere in the
 *  value counts, calc() included, since that is still a size chosen by hand. */
export const countRawSizes = (css: string) =>
  (css.replace(/\/\*[\s\S]*?\*\//g, '').match(/(?<![\w-])(?:min-|max-)?(?:width|height)\s*:[^;}]*?\d+px/g) || []).length

/** Compare per-file raw counts of one control against the ratchet's baseline.
 *  It must match exactly: a count above it is new debt, and one below it is
 *  paid-down debt the baseline has to record, or the room would be spent again
 *  later. `what` names the control in the report. */
export function checkRaw(counts: Record<string, number>, baseline: Record<string, number>, what: string) {
  const failures: string[] = []
  for (const [file, n] of Object.entries(counts)) {
    const base = baseline[file] ?? 0
    if (n > base) failures.push(`${file}: ${n} raw ${what}, baseline is ${base}`)
    else if (n < base) failures.push(`${file}: down to ${n} — lower ${file} to ${n} in the baseline`)
  }
  for (const [file, base] of Object.entries(baseline))
    if (!(file in counts) && base > 0) failures.push(`${file}: no longer counted — remove ${file} from the baseline`)
  return failures
}

/** Rules that animate movement (a keyframes block changing transform or
 *  background-position) with no rule for the same selector inside any
 *  prefers-reduced-motion block. Reduced motion keeps the state change and
 *  drops the movement, so a fade is left alone. */
export function findUnreducedMotion(sheets: { file: string; css: string }[]) {
  const clean = sheets.map(s => ({ file: s.file, css: s.css.replace(COMMENT, m => m.replace(/[^\n]/g, ' ')) }))
  const moving = new Set<string>()
  const reduced = new Set<string>()
  const norm = (sel: string) => sel.trim().replace(/\s+/g, ' ')
  for (const { css } of clean) {
    for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g))
      if (/transform|background-position/.test(m[2])) moving.add(m[1])
    for (const m of css.matchAll(/@media[^{]*prefers-reduced-motion[^{]*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g))
      for (const r of m[1].matchAll(/([^{}]+)\{[^{}]*\}/g)) for (const sel of r[1].split(',')) reduced.add(norm(sel))
  }
  const found: { file: string; line: number; selector: string; keyframes: string }[] = []
  for (const { file, css } of clean) {
    const outside = css
      .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, m => m.replace(/[^\n]/g, ' '))
      .replace(/@media[^{]*prefers-reduced-motion[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, m => m.replace(/[^\n]/g, ' '))
    for (const m of outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const anim = m[2].match(/animation(?:-name)?\s*:\s*([^;]*)/)
      const name = anim?.[1].split(/[\s,]+/).find(w => moving.has(w))
      if (!name) continue
      const line = css.slice(0, m.index + m[1].length - m[1].trimStart().length).split('\n').length
      for (const sel of m[1].split(','))
        if (!reduced.has(norm(sel))) found.push({ file, line, selector: norm(sel), keyframes: name })
    }
  }
  return found
}

/** Lines that set caps or the mono face by hand. Both belong to one rule,
 *  .meta in primitives.css, for a count or a time; code gets the mono face from
 *  base.css. Free, they spread twice: twenty rules set mono on section labels,
 *  counts, hosts and loading text until one Settings row switched face twice,
 *  and tracked caps was written thirteen times before .eyebrow existed. */
export const findCostume = (file: string, css: string) =>
  css.split('\n').flatMap((line, i) => {
    if (line.includes('token-lint-ignore')) return []
    if (file === 'components/primitives.css' && line.startsWith('.meta{')) return []
    const code = line.replace(/\/\*.*?\*\//g, '')
    const caps = /text-transform:\s*uppercase/.test(code)
    const mono = file !== 'foundation/base.css' && /font-family:\s*var\(--font-mono\)/.test(code)
    return caps || mono ? [i + 1] : []
  })
