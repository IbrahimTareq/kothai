# Kothai design system

Everything visual comes from a token in `apps/web/styles/foundation/tokens.css`. If a
value is not a token, it is either a documented exception or a bug —
`npm run lint:tokens` tells you which.

## The rules

1. **Colour carries no brand.** The palette is black, white, and opacity.
   Hierarchy comes from `--ink` → `--ink-dim` → `--ink-mute` → `--ink-faint`,
   never from a new hue. The only colours in the system are the functional
   status hues `--danger`, `--warn`, `--ok`.
2. **Headings are semibold and lightly tightened.** `--fw-heading` (600) with
   `--tracking-heading` (-.025em). This comes from the Ask landing headline,
   which the whole app was aligned to.
3. **Body text tracks neutral.** `--tracking-normal`. Tracking tightens only as
   type gets larger — `--tracking-tight` for small UI text, `--tracking-tighter`
   at 28px+.
4. **Type is never bold.** `--fw-bold` exists for one third-party brand tag and
   should not spread. `<b>` and `<strong>` are medium (`--fw-medium`) in
   `base.css`; a bare `<b>` had been rendering Settings' RAM figures at 700.
5. **Two faces, two jobs.** Geist is everything a person reads — headers,
   labels, counts, sizes, times, status. Geist Mono is only literal text they
   might copy or type: code, a file name, a token, an endpoint, a model id in
   its field. It arrives through `<code>` or `.mono`, never a hand-written
   `font-family`; `lint:tokens` fails one. Mono had spread to section labels,
   counts, hosts and loading text in tracked caps until a single Settings row
   switched face twice, and `<code>` had no face at all, so file names fell
   through to the browser's own monospace — a third typeface. Labels are
   sentence case; hierarchy comes from size, weight and ink, not caps.
6. **Surfaces are white at low opacity** (`--panel`, `--panel-2`, `--panel-3`)
   over `--bg`, separated by hairlines (`--line`, `--line-2`), not by shadows.
7. **Both themes always.** Every colour must resolve sensibly under
   `:root` and `:root[data-theme="light"]`. A hardcoded white is a light-theme
   bug waiting to happen — this is how the send button once became invisible.
8. **The accent is tintable.** Users can set a custom `--accent` in Settings,
   written onto `documentElement` at runtime (`App.tsx`). Anything that fills
   with the accent must use `--accent` / `--accent-hover` / `--on-accent`, never
   a literal, or it will not follow their choice.

## Choosing a value

Pick by role. The scales are closed sets — if the value you want is not there,
the right move is to use the nearest step, not to add one.

| Axis | Tokens | Notes |
|---|---|---|
| Type size | `--text-2xs` 11 · `--text-xs` 12 · `--text-sm` 14 · `--text-md` 16 · `--text-xl` 20 · `--text-3xl` 28 | one role per step: counts · labels · UI body · reading text · titles · article headline (roles in `tokens.css`); `--text-display-fluid` for the Ask hero |
| Weight | `--fw-normal` `--fw-medium` `--fw-heading` `--fw-bold` | headings use `--fw-heading` |
| Tracking | `--tracking-normal` `--tracking-heading` `--tracking-tight` `--tracking-tighter` `--tracking-mono` | tightens as size grows |
| Leading | `--leading-none` → `--leading-normal`, plus `--leading-chat` | |
| Spacing | `--space-0` → `--space-48` | named by px on purpose: `--space-12` is 12px, so two people pick the same one |
| Radius | `--radius-xs` (2px) → `--radius-2xl` (16px), `--radius-full`, `--radius-circle` | `--radius-md` (8px) is the most common |
| Control size | `--control-sm` (28) `--control-md` (32) `--control-lg` (40) `--control-xl` (46) | button and input footprints |
| Motion | `--dur-fast` `--dur-mid` `--dur-slow` `--dur-slower`, `--ease-out` `--ease-entrance` `--ease-in-out`, `--delay-sm` | |
| Stacking | `--z-base` → `--z-modal` | named by job; never pick a number |

**Spacing above 48px is layout, not rhythm** — mobile composer clearance, hero
padding. Those stay literal and the linter ignores them.

**Focus is one monochrome ring.** `:focus-visible` draws `--focus-ring`, a
2px `--ink` outline offset from the control, so a Tab shows it and a click
does not. The browser's own ring had been showing through in the OS accent,
an orange-gold the palette does not have. Combobox rows draw it inset,
because their scrolling list clips anything outside. A `<Menu>` row shows
focus as its highlight fill instead: Radix focuses the row under the pointer,
and Chrome counts that as `:focus-visible`, so a ring there followed the
mouse. A rule may hide the ring only with
`token-lint-ignore` naming what shows focus instead: a field's border, the
composer's shell, the search underline, or an editor that exists only while
focused. `lint:tokens` fails a bare `outline:none`.

**Reduced motion keeps the state change and drops the movement.** Under
`prefers-reduced-motion: reduce` a fade stays and a slide, scale or sweep does
not: the capture modal fades instead of rising, the loading shimmer holds still,
the thinking dots pulse without bouncing. `lint:tokens` fails any rule that
animates `transform` or `background-position` without a rule for the same
selector in a reduced-motion block.

**Motion at or above .5s is choreography, not feedback** — the thinking dots,
caret blink, skeleton sheen, fab ring. Those stay bespoke in their `@keyframes`
and are deliberately off the duration scale.

## Components

`apps/web/ui/` holds the React primitives; `apps/web/styles/components/primitives.css`
styles them. **Buttons are `<Button>`** (`apps/web/ui/Button.tsx`), the only
writer of the `.btn` class list — `npm run lint:tokens` fails a hand-written
`className="btn …"` anywhere else. Its props compose freely:

| prop | values |
|---|---|
| `size` | `xs`, default, `lg`, `icon` (square, glyph centred) |
| `tone` | default, `solid`, `ghost` |
| `danger` | flag; with `tone="solid"` it is the filled confirm of an arm/confirm pair |
| `asChild` | puts the box on the child instead: an `<a download>`, a `<label>` round a file input |

The sizes were lifted from buttons that already existed rather than invented,
so the scale describes the app. There are no per-view aliases of `.btn` left —
`.row-btn` and `.spaces-new-btn` were grouped straight into these rules, and
`.conn-btn`/`.wizard-test`/`.chat-confirm`/`.onboarding-start`/`.space-form-go`
each hand-rolled the same box separately; all are gone now, and
`npm run lint:tokens` fails any new one. The other button-shaped classes —
`.rail-btn`, the composer's `.send-btn`/`.attach-btn` and the rest — are
distinct components with their own box, but each is still a raw `<button>` a
view drew. They sit on a ratchet
(below) until each becomes `<Button>` or its own primitive in `apps/web/ui/`.

**Boxed text fields are `<Input>` and `<Textarea>`** (`apps/web/ui/Input.tsx`):
Settings' field box, made the box for every surface. `compact` for fields that
list many short values (the model combobox, the rule-tag filter); `danger`
focuses red inside a destructive confirm. Seven boxed fields had drifted into
five backgrounds, three focus colours, three paddings and two radii, two with
no focus style at all; every one now reaches 44px on touch, not only the erase
confirm. In-place editors — a canvas note, a chat or space rename, a tag pill,
the composers, Everything's underline search — take the shape of what they edit
and stay raw fields on the ratchet below.

**A glyph is named by `<Tooltip>`** (`apps/web/ui/`, on Radix): a short `label`,
or a `label` over a `detail` sentence for a tip that explains.
It shows on hover and on keyboard focus, closes on Escape, and is portaled on
`--z-portal`. It is never the accessible name — the trigger carries its own
`aria-label`, which the rail's buttons need on a phone, where they are tabs and
no tip shows. It replaced three hand-rolled tips (the rail's, Expanded's actions,
a smart space's spark) that answered to the mouse only.

**Pills are `<Chip>`** (`apps/web/ui/`): Everything's filters, a space's rule
tags, an item's tags. `on` for an applied filter (it sets `aria-pressed`),
`compact` in a list rather than on a toolbar, `add` for the dashed "+ …", and
`removable` for a pill whose click takes it away — an ×, red on hover. It
absorbed Expanded's own tag pills, whose annotation had deferred exactly this,
and settled "add one" on the dashed, quiet pill: "+ Add tag" had been a filled
accent in the same sidebar as a dashed "Add to space".

**A modal is `<Dialog>`** (`apps/web/ui/`, on Radix): the item view and quick
capture. It traps focus, hides the page behind it from a screen reader, names
itself with a `title` it reads out but does not show, opens on the panel (or on
`initialFocus`), closes on Escape or an outside press through Radix's layer
stack, and returns focus to what opened it. Both were plain divs with none of
that: Tab walked out of the item view into the board, and closing one dropped
focus on `<body>`.

**The second step of an irreversible action is `<Confirm>`** (`apps/web/ui/`): a
question, a filled confirm, and Cancel — boxed under a settings row, or
`inline` in a row or header; `danger` when it destroys something, `guard` for a
word to type first. It moves focus to the decision when it appears, and Escape
cancels. It replaced six hand-built confirms, of which two answered Escape, one
moved focus, and one — the chat row's — confirmed with an outline button.

**The name over a section or beside a field is `.eyebrow`**: 12px medium in
`--ink-mute`, sentence case — the role Settings already called the eyebrow. It
was mono 10px in tracked caps, the most repeated mark in the app and the one
that most made it read as a terminal costume.
Ask's chat history, Settings' groups, Expanded's sections and field labels, a
menu's title and a code block's language all carry it, and keep only layout in
their own rule. It had been written thirteen times in three sizes, two
trackings and three greys; `lint:tokens` now fails `text-transform:uppercase`
in any sheet. It once failed only 10px caps outside `primitives.css`, which let
a canvas frame's name and hint keep tracked caps at 12px.

**Every page opens with `<PageHeader>`** (`apps/web/ui/`). Two rows: identity
(`lead`, `title`, a `meta` count, `actions` on the right) over a toolbar
of `filters` on the left — what is shown — and `display` on the right — how
it is shown. One title size (`--text-xl`), one gutter, the title at the same
height on every page, and no rule under it: the toolbar row is the edge.
Before, Everything had no title, Settings set its own at `--text-2xl` in an
icon tile, and a space drew a hairline no other page had. The Ask landing is
the exception — its headline is the prompt, not a page title.

A page inside another (a space in a space) adds a `trail` above the identity
row: the pages above it, each a way back up.

**Pick-one-of-a-few is `<Segmented>`** (`apps/web/ui/`), on Radix's toggle
group: a `label`, a `value`, an `onChange` and `options` of `{ value, label,
title? }`, where `title` is also the accessible name of an icon-only option.
It is a radiogroup with arrow-key movement, and a click on the chosen option
does not clear it. Five were hand-drawn before, in two boxes and four
accessibility patterns; the model residency picker's flush, hairline-split box
is gone, so Settings no longer shows two kinds of segment on one page.

**Menus and popovers are `<Menu>` and `<Popover>`** (`apps/web/ui/`), on Radix,
which owns focus, arrow keys, Escape and outside clicks. `<Menu>` is a list of
actions and takes its items as data (`label`, `trailing`, `checked`,
`onSelect`, `keepOpen`), so every row is drawn the same way; a checkable item
keeps the menu open to toggle several in a row, and a `keepOpen` item is a
step inside the menu (a space's "Move to…" swaps in its targets) rather than
an action. `<Popover>` is for anything else: a
field, a hint, a list you filter. Given a `trigger` it is modal; given an
`anchor` instead it is a combobox's list, which leaves focus in the field —
the endpoint model field's list was an absolute `ul` its accordion clipped to
one row and the next accordion painted over, each patched by a workaround. Both are portaled to `<body>` on `--z-portal`,
above the expanded item, and styled by `.menu`/`.pop` in `primitives.css`. They
replaced three hand-built pickers that had two surfaces, two radii, three row
fills and a z-index that put one of them under its neighbours.

A view may still pass a `className` for genuine layout, the way `.mf-delete`
pins itself right. What it may not do is rebuild the box. (`.chat-more`,
`.remote-model-toggle` and Expanded's `.del` restyle it today — debt, not
precedent.)

## Deliberate exceptions

Three things sit outside the system on purpose. Don't "fix" them.

- **The Ask surface.** `.core` uses chat-specific tokens (`--leading-chat`,
  `--chat-*`, `--shadow-*`) ported from the ai-sdk chatbot reference — a 1.65
  leading with soft shadows instead of hairlines. Its *type* treatment was
  promoted to the app-wide default; its *surfaces* remain local. Its 13px size
  (`--text-chat`) did not survive the ladder cut: it was a third body size
  between 12 and 14, and Ask now reads at `--text-sm`.
- **Content overlays.** Controls, badges and labels that float over user
  imagery or video sit on `--scrim` (`--scrim-hover` when pressed) with a
  `--color-white` glyph — tokens that are the same in both themes, because
  their backdrop is the media, not a themed surface. They were literals that
  had drifted across four alphas, and one used a themed overlay token and paled
  on light. The same holds for `--letterbox` behind media that does not fill
  its frame and `--backdrop` behind a dialog: one value in both themes, on
  purpose.

## The guardrail

```bash
npm run lint:tokens
```

Runs automatically as part of `npm run build` and `npm test`, and covers two
surfaces.

Across every sheet under `apps/web/styles/` it fails on raw font sizes, colours, radii, spacing
under 48px, line-heights, z-index values, durations under .5s, and on any `var(--x)` with no
definition and no fallback — that last one silently drops the property, which is
how an undefined `--fg` once made the "Create space" button render
white-on-transparent.

In `apps/web/**/*.tsx` it fails on `style={{...}}` objects containing literal
colours, literal px, or literal numbers for layout properties, because a
component can otherwise bypass the whole system in one line. Genuinely dynamic
inline styles are the legitimate use and still pass — interpolations are
stripped before the literals are examined, so
``style={{ transform: `translate3d(${x}px, 0, 0)` }}`` is fine while
`style={{ padding: 9 }}` is not.

It also fails any rule outside `primitives.css` that declares a whole button box
— `cursor:pointer` with `padding`, `border-radius` and `font-size`. This is the
rule that keeps `.btn` the default. It keys on the chrome rather than the class
name, because a name-shaped rule would be satisfied by calling the next
hand-rolled button `.wizard-test`, which is precisely how the last one happened.
Five controls are annotated exceptions: a floating action circle, a segment,
an inline citation ref, a scroll affordance and a dashed add affordance. Two
combobox list rows were exceptions too, until both became `.menu-item`.

The markup half of the same rule: outside `apps/web/ui/`, any `className`
carrying `btn` or `btn--*` fails. It has no escape hatch — use `<Button>`.

And a raw `<button>` or raw field (`<input>`, `<textarea>`, `<select>`)
outside `apps/web/ui/`, or a fixed pixel width or height in a stylesheet, is debt
on a ratchet. `scripts/raw-baseline.json` records each file's counts (65
buttons across 14 files when it landed; fields joined at 11, pixel sizes at
140 — many of those legitimate, a thumbnail or an icon box, which is why they
are counted rather than banned), and a count must match it exactly: one above is new debt, one
below means the baseline has to be lowered to record the payment. A new control
is a `<Button>` or a new primitive in `apps/web/ui/`, never a fresh box in a view.
The baseline is diffed against `HEAD` like the shape ratchet's, so raising a
number by hand fails until it is committed.

To allow a value that genuinely cannot be a token, annotate the line and say why:

```css
color:#ff4500;  /* token-lint-ignore: Reddit brand orange, not ours */
```

## Testing

Two automated layers, and one that is still human.

`npm run lint:tokens` proves every value comes from a token.

`test/client/design-tokens.test.ts` proves the resolved colours are *usable*:
body-text tokens clear WCAG AA in both themes, popover surfaces are opaque, the
accent hover stays visible against the page, and no colour token is defined for
dark only.

`test/client/style-pairings.test.ts` proves the stylesheets *pair* them
correctly. A token being individually fine says nothing about the rule that puts
it on top of another one: `.conn-btn.primary` filled with `--accent` and inked
with `--accent-ink` — a legacy alias that resolved to the accent itself — and rendered white
on white in dark, near-black on near-black in light, passing both other layers.
Every rule declaring `color` and `background` as plain `var()` references is now
checked in both themes, at 3:1 for controls and a bare perceptibility floor for
the deliberately recessive ones (`--ink-faint` inks, `--scrim` backdrops).

All three read the stylesheets rather than a browser, so they are deterministic
across machines — unlike pixel screenshots, whose baselines differ between macOS
and CI.

Together those cover the bug class that produced every defect found during the
sweep: a value that was correct in one theme and broken in the other.

What is still **not** covered automatically is composition — layout, overlap,
whether spacing reads well. There are no visual regression tests. The place to
look is `/ui` on the dev server (`pnpm dev`, port 5174): every primitive in
`apps/web/ui/` in each of its states, with a theme switch, and dev-only — the
production build drops it. `test/client/playground.test.ts` fails if a primitive
is missing from it. Any change to spacing, size or layout still needs checking
there and in the app, in **both themes**, and on mobile if it touches the
composer or rail.
