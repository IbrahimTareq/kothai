---
name: Kothai
description: A self-hosted archive for every thought, picture, link or file, and a way to ask it where things are.
colors:
  bg: "#000"
  bg-raise: "#0a0a0a"
  panel-2: "rgba(255,255,255,.07)"
  panel-3: "rgba(255,255,255,.10)"
  ink: "#fff"
  ink-dim: "rgba(255,255,255,.88)"
  ink-mute: "rgba(255,255,255,.60)"
  ink-faint: "rgba(255,255,255,.35)"
  line: "rgba(255,255,255,.14)"
  line-2: "rgba(255,255,255,.09)"
  line-hover: "rgba(255,255,255,.28)"
  accent: "#fff"
  on-accent: "#000"
  danger: "#f87171"
  warn: "#ffcf5a"
  ok: "#8fe3b0"
  scrim: "rgba(0,0,0,.62)"
  scrim-hover: "rgba(0,0,0,.8)"
  backdrop: "rgba(0,0,0,.72)"
  letterbox: "#000"
  bg-light: "#f6f5f1"
  bg-raise-light: "#ffffff"
  ink-light: "#111"
  ink-dim-light: "rgba(17,17,17,.86)"
  ink-mute-light: "rgba(17,17,17,.66)"
  line-light: "rgba(17,17,17,.14)"
  backdrop-light: "rgba(246,245,241,.8)"
  accent-light: "#111"
  on-accent-light: "#fff"
  danger-light: "#b42318"
  warn-light: "#92400e"
  ok-light: "#15803d"
typography:
  display:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "clamp(26px, 3vw, 36px)"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-.02em"
  title:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "32px"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-.02em"
  section:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "22px"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-.02em"
  body-reading:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "normal"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  control:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "normal"
  label:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  meta:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: ".06em"
  mono:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
rounded:
  sm: "4px"
  lg: "12px"
  field: "26px"
  full: "999px"
spacing:
  space-2: "2px"
  space-4: "4px"
  space-6: "6px"
  space-8: "8px"
  space-10: "10px"
  space-12: "12px"
  space-14: "14px"
  space-16: "16px"
  space-18: "18px"
  space-20: "20px"
  space-22: "22px"
  space-24: "24px"
  space-28: "28px"
  space-32: "32px"
  space-36: "36px"
  space-40: "40px"
  space-44: "44px"
  space-48: "48px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.full}"
    height: "36px"
    padding: "0 16px"
  button-solid:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.full}"
    height: "36px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-mute}"
    rounded: "{rounded.full}"
  button-danger-solid:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.bg}"
    rounded: "{rounded.full}"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-dim}"
    rounded: "{rounded.full}"
    height: "36px"
    padding: "0 14px"
  chip-on:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
  segmented:
    backgroundColor: "transparent"
    textColor: "{colors.ink-mute}"
    rounded: "{rounded.full}"
    height: "36px"
  tile:
    backgroundColor: "transparent"
    rounded: "{rounded.sm}"
  field:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.full}"
  composer:
    backgroundColor: "{colors.bg-raise}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
  menu:
    backgroundColor: "{colors.bg-raise}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "6px"
  headline-tile:
    backgroundColor: "{colors.bg-raise}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "16px"
  rail-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink-mute}"
    rounded: "{rounded.lg}"
    size: "46px"
  rail-button-active:
    backgroundColor: "{colors.panel-2}"
    textColor: "{colors.ink}"
  overlay-action:
    backgroundColor: "{colors.scrim}"
    textColor: "#fff"
    rounded: "50%"
    size: "28px"
---

# Design System: Kothai

The source of truth is `apps/web/styles/foundation/tokens.css`. `docs/design-system.md` carries the rules and the history behind them, and `pnpm test` enforces them (`lint:tokens`, the style-pairing contrast tests, the raw-control ratchet). This file describes the system for anyone generating new screens. Where it disagrees with those files, they win.

## Overview

**Creative North Star: "The Quiet Archive"**

Kothai is a private room for things you kept. The interface is black, or warm paper in the light theme, with ink and nothing else, so the colour on screen comes from what you saved: a video thumbnail, a photo, an article's lead image. Chrome recedes so the archive can be seen. The quiet is structural, not timid: every value on screen comes from a closed scale, so nothing looks improvised.

Large light titles, generous margins and thin lines do the organising. Things you press are pills; pictures are nearly square; layers that float are soft-cornered and flat. Body text is 14px, controls are 36px tall (44px on touch), and a page opens with one title row and one toolbar row over a hairline. Both themes are first-class: every colour is defined twice and tested in both.

Two looks are ruled out. The first is **terminal costume**: mono type spread across labels and hosts, tracked uppercase micro-labels, scanlines, grids and glow. Small mono caps are allowed for a count or a time and nothing else, and the linter holds that to one rule. The second is **branded SaaS colour**: a signature hue, gradient CTAs, tinted icon tiles. The only hues are the three status colours.

**Key Characteristics:**
- Black or warm paper, ink, and nothing else; colour comes from saved media and status alone.
- Titles are large and light. Size and space rank things, not weight.
- Hairlines, not boxes or shadows, separate things.
- Three shapes: square pictures, soft layers, pill controls.
- One filled control on a page: Capture.
- One sans (Geist) for everything a person reads; Geist Mono for text they might copy, and for counts and times.
- Closed token scales for every axis, enforced by `lint:tokens`.
- Dark and light themes defined together and tested together.

## Colors

### Primary
- **Turned Ink** (`accent`, `on-accent`): the page reversed. White on black, near-black on paper. There is one per theme and no setting for it.

### Neutral
- **Page** (`bg`): black, or warm paper (`bg-light`).
- **Raised** (`bg-raise`): the one other surface, opaque in both themes. Menus, tooltips, dialogs, headline tiles, the composer.
- **Washes** (`panel-2`, `panel-3`): states, not surfaces. A hover, a chat bubble, an empty picture, the rail's current icon.
- **Ink Ladder** (`ink` → `ink-dim` → `ink-mute` → `ink-faint`): titles and values; running text; labels, counts, placeholders and quiet controls; and what nobody has to read.
- **Hairlines** (`line`, `line-2`, `line-hover`): `line` outlines a control, `line-2` divides rows. A field's border goes to full `ink` on focus.

### Status
- `danger`, `warn`, `ok`: the only hues in the system, and only for state. Each is darkened in the light theme to clear 4.5:1 on paper.

### Media overlays
- **Scrim** (`scrim`, `scrim-hover`): the dark glass a control or badge sits on over a photo or video, always with a white glyph, the same in both themes. **Letterbox** is black behind media that does not fill its frame. **Backdrop** behind a dialog is the page faded, so it follows the theme.

### Named Rules
**The No Brand Hue Rule.** Hierarchy comes from the ink ladder, never from a new colour. If you are reaching for a hue to make something stand out, use a step up the ladder or the accent fill instead.

**The Both Themes Rule.** Every colour you use must resolve under `:root` and `:root[data-theme="light"]`. A hard-coded white is a light-theme bug; that is how the send button once vanished.

**The Readable Ink Rule.** Anything a person reads is `ink-mute` or stronger, which clears 4.5:1 on the page and in a field in both themes. `ink-faint` is for what nobody has to read.

**The One Fill Rule.** A page has one filled control, Capture. A dialog or form may fill its own confirm, and the alert bar across the top of the window is filled because it has to be noticed once. Every fill uses `--accent` / `--accent-hover` / `--on-accent`.

## Typography

### Hierarchy
- **Display** (400, clamp(26px, 3vw, 36px), -.02em): the Ask landing headline only.
- **Title** (400, 32px, 28px on a phone, -.02em): every page title and an article's headline.
- **Section** (400, 22px, -.02em): a page's sections over a hairline, and the item panel's title.
- **Reading** (400, 16px, 1.65): an answer or an article. A headline tile and a settings row's name use the size at a tighter leading.
- **Body** (400, 14px, 1.5): the page default. Buttons are the same size at 500.
- **Label** (400, 13px, sentence case, `ink-mute`): the name beside a field, descriptions, small controls.
- **Meta** (400 mono, 11px, caps, +.06em): a count or a time.
- **Mono**: code, file names, tokens, endpoints. It arrives only through `<code>` or `.mono`.

### Named Rules
**The Two Faces, Two Jobs Rule.** Geist for everything a person reads; Geist Mono only for text they might copy or type. Never hand-write a `font-family`.

**The Meta Rule.** A count or a time takes `.meta`: 11px mono in small caps. Nothing else does. Labels, hosts and statuses are sentence-case Geist; `lint:tokens` fails caps or mono set anywhere else.

**The Never Bold Rule.** Headings are 400. 500 is the heaviest weight, for what you press and for `<b>` and `<strong>`.

## Layout

A 74px icon rail on the left with its icons gathered at the foot, and the page to its right with a 36px margin. On phones (640px and below) the rail becomes a flat bar along the bottom: Everything, Ask, Capture, Spaces, Settings, in words with Capture as a filled circle, and the margin is 16px.

Spacing is a closed scale named by pixel value: a 2px grid up to 24, then 4px steps to 48. Above 48px is layout and stays literal.

Item grids are image-led masonry: media bleeds to its own height with the caption beneath. Ask, Settings and an article are a single reading column, with text aligned left.

### Named Rules
**The Closed Scale Rule.** If the value you want is not on a scale, use the nearest step. Do not add one.

## Elevation & Depth

Flat. What floats is told apart by an opaque `bg-raise` surface, a `line` hairline and, for a dialog, the faded page behind it.

### Named Rules
**The Hairline Not Shadow Rule.** Separate things with `line-2`, outline controls with `line`. Nothing has a shadow, including what floats.

**The Opaque Float Rule.** Anything that floats over content (menus, popovers, tooltips, dialogs) sits on `bg-raise`, never a translucent panel. Three popovers on a 3% panel once rendered unreadable over content.

## Shapes

Three. Pictures and headline tiles are nearly square (4px). Menus, dialogs, bubbles and multi-line fields are soft (12px). Buttons, chips, fields and menu rows are pills. A composer uses 26px, which is a pill at one line and stays put as it grows.

## Components

Every component lives in `apps/web/ui/` and is styled in `apps/web/styles/components/primitives.css`. A view composes them and must not rebuild their boxes.

### Buttons
An outlined pill, 36px, 14px medium. **Solid** is the accent fill. **Ghost** has no border and `ink-mute` text. **Danger** has `danger` text; danger + solid is the filled confirm. Sizes: xs (28px), default, lg (46px), icon (square). Hover takes the border to `ink`; keyboard focus is a 2px `ink` ring.

### Capture
The one filled control on a page: a 48px pill in the bottom corner. Below 1100px that corner belongs to the page, so it is a 46px circle at the head of the rail, and on phones the round button in the middle of the bar.

### Chips
Outlined pills, 36px. `compact` is for lists: 28px, a `panel-2` fill in place of the outline, and an × that shows on hover or focus. `on` fills with the accent. `add` is `ink-mute`. `removable` reddens on its ×.

### Cards
A picture with a caption beneath and no box. A headline tile (a link, PDF or note) has a `bg-raise` surface and a `line-2` hairline, since it has no picture to give it an edge. On the desktop the add and remove buttons appear on hover or focus, as 28px scrim circles.

### Fields and composers
A transparent pill with a `line` border that goes to `ink` on focus. A textarea has 12px corners. The Ask and Capture composers start at one line and grow.

### Segmented control
Plain words with a ring round the chosen one, and no trough.

### Menus, popovers and tooltips
`bg-raise`, `line`, 12px corners, no shadow. Rows are pills, and the highlight is the focus indicator.

### Navigation
46px icon buttons in `ink-mute`. Hover and the current page both get a `panel-2` fill and `ink`. A tooltip names each on the desktop; the phone bar shows the words and a sliding dot instead.

### Page header
A 32px title with a `.meta` count beside it and actions on the right, over a toolbar of chips and segmented controls and a hairline. Nested pages add a breadcrumb trail above.

### Alert bar
A 40px strip in the accent fill across the whole window, above the rail and the page, which both move down for it. One centred line, one underlined link and a × at the edge. It is for a notice about the install, never for the result of an action.

### Rows
Settings, chats and sources are rows divided by `line-2`, never a stack of boxes.

### Ask
One 680px column at every size, which is about 85 characters a line; a wide window leaves the rest empty. The landing is a headline, the composer and the five latest chats, one line each. An open chat has a one-row bar over it: history, its name in `ink-mute`, its menu, new chat, all ghost. Send is an up arrow, with no outline until there is something to send, and becomes Stop until the answer's last word. Citations are raised numbers in `ink-mute`. Once the answer is finished its cited saves follow as tiles, three across, and a strip to swipe on phones, then one line for the rest: also considered, copy. The time of a message shows on hover or tap.

### Empty states
One line of text where the first row would be, and a button that is the way out. No picture.

## Do's and Don'ts

### Do:
- **Do** take every value from a token in `apps/web/styles/foundation/tokens.css`, and annotate a genuine exception with `token-lint-ignore` and its reason.
- **Do** step hierarchy through size first, then `ink` → `ink-dim` → `ink-mute`.
- **Do** use `<Button>`, `<Input>`, `<Chip>`, `<Segmented>`, `<Menu>`, `<Popover>`, `<Tooltip>`, `<Dialog>`, `<Confirm>` and `<PageHeader>` from `apps/web/ui/`, rather than drawing a box in a view.
- **Do** check every change in both themes at `/ui` on the dev server (port 5174), and on mobile if it touches the composer or rail.
- **Do** keep the state change and drop the movement under `prefers-reduced-motion`: a fade stays; a slide, scale or sweep does not.
- **Do** put controls that float over media on `scrim` with a white glyph.

### Don't:
- **Don't** introduce a brand hue, a gradient CTA or a tinted icon tile.
- **Don't** dress the app as a terminal: no mono labels or hosts, no tracked uppercase beyond `.meta`, no scanlines, grids or glow.
- **Don't** set a heading in medium, or anything at 600 or above.
- **Don't** box or fill something just to group it. Use a hairline or space.
- **Don't** add a shadow.
- **Don't** fill anything with a literal white or black where it should follow `--accent` or the theme.
- **Don't** hide the focus ring with a bare `outline: none`. Name what shows focus instead.
- **Don't** add a step to a closed scale. Use the nearest one.
