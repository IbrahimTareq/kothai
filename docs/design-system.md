# Kothai design system

Everything visual comes from a token in `apps/web/styles/foundation/tokens.css`. If a
value is not a token, it is either a documented exception or a bug —
`npm run lint:tokens` tells you which.

## The rules

1. **Colour carries no brand.** The palette is black, warm paper, and opacity.
   Hierarchy comes from `--ink` → `--ink-dim` → `--ink-mute` → `--ink-faint`,
   never from a new hue. The only colours in the system are the functional
   status hues `--danger`, `--warn`, `--ok`.
2. **Size and space make a heading, not weight.** Headings are `--fw-heading`
   (400) with `--tracking-heading` (-.02em), set well above the text they head.
   They were 600 until the redesign of 2026-12-22.
3. **Body text tracks neutral.** `--tracking-normal`. There is one tightened
   value, for headings, and one loosened, for `.meta`.
4. **Type is never bold.** Medium (`--fw-medium`) is the heaviest weight, for
   what you press and for `<b>`/`<strong>`, which `base.css` sets; a bare `<b>`
   had been rendering Settings' RAM figures at 700.
5. **Two faces, two jobs.** Geist is everything a person reads. Geist Mono is
   literal text they might copy or type: code, a file name, a token, an
   endpoint, a model id in its field. It arrives through `<code>` or `.mono`,
   never a hand-written `font-family`. Mono had spread to section labels,
   counts, hosts and loading text in tracked caps until a single Settings row
   switched face twice, and `<code>` had no face at all, so file names fell
   through to the browser's own monospace — a third typeface.
6. **`.meta` is the one exception, for a count or a time.** 11px mono in small
   caps, so a number is quiet and never mistaken for the thing it counts. It is
   one line in `primitives.css`, and `lint:tokens` fails caps or a hand-set mono
   face on any other. A label, a host, a status or a sentence is never `.meta`:
   labels are sentence case.
7. **Nothing is filled just to group it.** The page is `--bg`. What floats, or
   has to hold an edge of its own, is `--bg-raise`. `--panel-2` and `--panel-3`
   are states: a hover, a bubble, an empty picture. Rows are divided by
   `--line-2`, controls are outlined by `--line`, a box you type into by `--line-field`
   (3:1, since its outline is all there is to see), and there are no shadows.
8. **Three shapes.** Pictures are nearly square (`--radius-sm`), layers are soft
   (`--radius-lg`), and what you press or type in is a pill (`--radius-full`).
9. **One filled control on a page.** That is Capture. A dialog or form may fill
   its own confirm.
10. **Both themes always.** Every colour must resolve sensibly under
    `:root` and `:root[data-theme="light"]`. A hardcoded white is a light-theme
    bug waiting to happen — this is how the send button once became invisible.
    Anything filled uses `--accent` / `--accent-hover` / `--on-accent`. There is
    one accent per theme, the ink turned round, and no setting for it: this file
    described a custom accent for months that no code ever set.

## Choosing a value

Pick by role. The scales are closed sets — if the value you want is not there,
the right move is to use the nearest step, not to add one.

| Axis | Tokens | Notes |
|---|---|---|
| Type size | `--text-2xs` 11 · `--text-xs` 13 · `--text-sm` 14 · `--text-md` 16 · `--text-xl` 22 · `--text-3xl` 32 | one role per step: counts · labels · UI body · reading text · section headings · page titles (28 on a phone); `--text-display-fluid` for the Ask hero |
| Weight | `--fw-normal` `--fw-medium` `--fw-heading` | headings use `--fw-heading` |
| Tracking | `--tracking-normal` `--tracking-heading` `--tracking-caps` | caps is `.meta`'s alone |
| Leading | `--leading-none` → `--leading-normal`, plus `--leading-read` | read (1.65) is running text: an answer, a saved article, a note |
| Spacing | `--space-0` → `--space-48` | named by px on purpose: `--space-12` is 12px, so two people pick the same one |
| Page | `--gutter` `--topbar-h` `--under-head` `--rail` | every page's margins; `masonry-window.test.ts` mirrors them |
| Radius | `--radius-sm` 4 · `--radius-lg` 12 · `--radius-field` 26 · `--radius-full` · `--radius-circle` | by shape, above; `field` is for a composer, which grows |
| Control size | `--control-sm` (28) `--control-md` (36) `--control-lg` (40) `--control-xl` (46) | button and input footprints; md and lg are 44 on touch |
| Motion | `--dur-fast` `--dur-mid` `--dur-slow` `--dur-slower`, `--ease-out` `--ease-in-out`, `--delay-sm` | |
| Stacking | `--z-raised` → `--z-portal` | named by job; never pick a number |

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
composer's shell, the search pill, or an editor that exists only while
focused. `lint:tokens` fails a bare `outline:none`.

**Reduced motion keeps the state change and drops the movement.** Under
`prefers-reduced-motion: reduce` a fade stays and a slide, scale or sweep does
not: the capture modal fades instead of rising, a loading card holds still.
`lint:tokens` fails any rule that
animates `transform` or `background-position` without a rule for the same
selector in a reduced-motion block.

**Motion at or above .5s is choreography, not feedback** — the thinking dots,
skeleton pulse, the phone tabs' dot. Those stay bespoke in their `@keyframes`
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
`.rail-btn` and the rest — are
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
`--z-portal`. It goes inside a `<Menu>` or `<Popover>` trigger
(`trigger={<Tooltip label="More"><Button …/></Tooltip>}`), never a `title=`. It is never the accessible name — the trigger carries its own
`aria-label`, which the rail's buttons need on a phone, where they are tabs and
no tip shows. It replaced three hand-rolled tips (the rail's, the item view's actions,
a smart space's spark) that answered to the mouse only.

**Pills are `<Chip>`** (`apps/web/ui/`): Everything's filters, a space's rule
tags, an item's tags. `on` for an applied filter (it sets `aria-pressed`),
`compact` for a soft fill in a list rather than an outline on a toolbar: an
item's tags, a space's rule tags (its × shows on hover or focus, and always on
touch), `add` for the quiet "+ …", and
`removable` for a pill whose click takes it away — an ×, red on hover. It
absorbed Expanded's own tag pills, whose annotation had deferred exactly this,
and settled "add one" on the quiet pill: "+ Add tag" had been a filled accent
in the same sidebar as an outlined "Add to space".

**The item view's sidebar is read before it is edited.** Title, source and
gist (an article or a PDF prints its title and gist on the stage, so not
there), then tags, a note and spaces, each under an `.eyebrow` label: no titles,
rules, counts or boxes at rest, since hardly an item has a note or a space and
three titled boxes read as a form to fill in. One rhythm separates them: 36px
between sections, 12px from a label to its content, 8px between tags. Its foot
holds one labelled way out, only where the stage has none, and a "…" menu for
the rest.

**An answer is read before it is checked.** On Ask the prose is the only thing at
full strength. A citation is a raised number in `--ink-mute`, not a filled chip:
several to a paragraph, the chips were the strongest marks on the page. The
sources wait for the last word, then sit under the text as tiles in citation
order, and one line below holds everything else (also considered, copy, the
time). While it writes, the only sign is one pulsing dot and Stop in the
composer. An open chat's bar is all ghost buttons round a quiet title, since the
title repeats the question under it. A failure or a stop is one line of text
with none of an answer's furniture.

On a phone the sources are one line under the answer, up to three small pictures
and a count, and it opens them in a sheet: a card for each ran longer than the
answer. The question is a bubble on the right, as on the web, and the wait is the
words "Kothai is thinking".

**Asked to see saves, the saves are the answer.** "Show me cricut videos" had been
answered with 1,500 characters describing seven videos. It is now one line and the
library's own cards, two columns on a phone and three on the web, then "See all 12"
when a search finds more. Nothing is cited, and the chat opens at the question, not
at the end: the best are first. Every other question is answered in words, with the
sources folded. One that only names a save ("video about places to eat in Lucknow") asks
to see it, and a single save is a wide card with its gist beside its picture.

**A save opened on a phone is short.** Its picture, where it is from, its title and
one gist; everything else it holds is a line with how much of it there is, opened in
place (`ui/Fold.tsx`). What was said in it is read in a view of its own, under what
plays it: twenty screens of transcript had stood between a video's key points and
its tags. No menu: its site's name opens it there, its tags
are words under the gist, each opening what else has it, and Delete is a muted bin in
the bar. Your note is written in the
composer's box, with its round button, and closing its sheet keeps what was typed. A pill at
its foot asks about it. A transcript is short passages at full width, not a column
of times: a press on the words plays from them, the one being said stands out, and the
page goes along until it is scrolled. Not tabs, whose contents people miss,
nor a sheet, which is not for reading.

**Adding is one box** (`ui/AddSheet.tsx`): a link, a note, speech, photos and files go in
the same one, wait there to be looked over, and a line under it says what saving would
do. One that is refused stays with the reason; the rest are saved.

**A card held down is picked**, and every tap after picks or lets go (`ui/PickBar.tsx`): a
ring and a tick over it, never a change of its size, which would move the wall. The bar
that comes says how many and what can be done, and Back or its cross ends it.

**Everything is filtered on one sheet** (`ui/FilterSheet.tsx`), behind the glyph in its
search: kind, source, date and tags. A choice says how many it would leave, one that would
leave none is not there, and the button says how many it shows. Years, then months: a date
is remembered roughly. Tags are a few and a search, since a library has thousands. What is
on is a pill under the search, with a cross.

**What is still on its way says so** (`ui/Working.tsx`): the mark's pen going round, and a
few words for what is coming, where it will come.

A big import is a line over Everything (`ui/Importing.tsx`): the loop drawn as far as it
has come, how many are left and for how long, and that it is done.

**A card pulled down is read afresh** (`ui/PullAgain.tsx`): the mark's loop is drawn as
far as it is pulled, and closed, with a buzz, letting go does it.

**Voice is a quiet mic inside the box, left of its button.** Listening, a line of dots
stretches with the voice, between a cross that takes it back and a square that ends it.
What was said waits in the box: nothing spoken is sent or saved by itself.

**Sharing to Kothai is the one place with colour of its own** (`SavedView.kt`, Android):
the mark's blue and warm paper drift over the app it came from, and the mark's loop draws
itself round "Saved". Only once the server has it; anything else is said plainly.

**Declutter is a small pile to work through.** One picture in its own shape, straight,
with the next two leaning out from under it; its title, how long ago, and two buttons
that look alike, so that neither is the answer expected. Pulled, the card fills the
button on its way, `--ok` or `--danger`, whole at the point that decides, which is felt. No page title, count or box.
A pile ends: what was kept, what was let go and a way back for it, the week's three
worth another look, and the next only when asked for.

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
word to type first. It moves focus to the decision when it appears (`cancelFirst`
puts it on Cancel, for emptying the trash, where Enter pressed twice would wipe
everything), and Escape cancels. It replaced six hand-built confirms, of which two answered Escape, one
moved focus, and one — the chat row's — confirmed with an outline button.

**The name beside a field or over a short list is `.eyebrow`**: 13px in
`--ink-mute`, sentence case. A menu's title, a field's label and a code block's
language carry it, and keep only layout in their own rule. It was mono 10px in
tracked caps, the most repeated mark in the app and the one that most made it
read as a terminal costume, written thirteen times in three sizes, two trackings
and three greys. **A section of a page is a real heading** instead, 22px over a
hairline (`.recent-h`). Ask's recent chats are a list under
the composer rather than a section, so their heading is the quiet one.

**A Settings page is one list of rows, and a row has two voices.** A 16px title and
one 13px sentence in `--ink-mute`, held to 58 characters, with the control on the
right; hairlines between rows and none at either end. What a row is set to now is
that sentence, not a brighter line under it. No headings: over one row, a heading
says the row's name twice. A row that only opens is `<SettingsFold>`, the whole
line with a chevron; a button is for a row that does something, and its label
does not repeat the title ("Erase…", not "Erase all data…"). A second, rarer
action beside it is ghost. Red is for Erase and for a confirm.

**Every page opens with `<PageHeader>`** (`apps/web/ui/`). Two rows: identity
(`title`, a `meta` count, `actions` on the right) over a toolbar
of `filters` on the left — what is shown — and `display` on the right — how
it is shown. One title size (`--text-3xl`), one gutter, the title at the same
height on every page, and a hairline under the toolbar, where the page scrolls
away.
Before, Everything had no title, Settings set its own at `--text-2xl` in an
icon tile, and a space drew a hairline no other page had. The Ask landing is
the exception — its headline is the prompt, not a page title — and so is an
open chat, whose one-row bar (`ChatBar`) carries history, its name and new chat:
a 32px title over a conversation is a second headline competing with the answer.

A page inside another (a space in a space) adds a `trail` above the identity
row: the pages above it, each a way back up.

**A space is a cover, a name and a count.** The cover is pictures only, up to
three, or the newest note's words when it has no picture; an empty one is a plain
field. No mark says a space is smart: its own header does, as "Auto-adds" and the
tags. Spaces inside a space are short rows, one small picture beside the name,
because full cards competed with the board under them. What you do to a space is
in its "…" menu, adding a description included, so a header at rest holds nothing
that is only a prompt.

**Pick-one-of-a-few is `<Segmented>`** (`apps/web/ui/`), on Radix's toggle
group, drawn as plain words with a ring round the chosen one: a `label`, a `value`, an `onChange` and `options` of `{ value, label,
title? }`, where `title` is also the accessible name of an icon-only option.
It is a radiogroup with arrow-key movement, and a click on the chosen option
does not clear it. Five were hand-drawn before, in two boxes and four
accessibility patterns; the model residency picker's flush, hairline-split box
is gone, so Settings no longer shows two kinds of segment on one page. `tiles` is
for options that are a picture (`.seg-pic`) over words, with the ring round the
picture: first run's example links. Each says its `ratio` and keeps that shape, and
the pictures of a row come out one height. Three equal boxes had made a video, an
article and a recipe look like one thing.

**An AI service is shown by its own mark** (`<Icon name={id}>`, the catalogue's id),
in ink like every other brand's, beside its name or in place of it on a line that
says what it does. A key that is recognised lights its service and dims the rest.
A model wears its maker's mark (`domain/modelMark.ts`), so `anthropic/claude-…` on
OpenRouter is Claude's.

**What a settings row is for is behind an ⓘ** beside its title (`tip` on
`<SettingsRow>`), and its sentence is left to say how things stand. The tip is a
`<Tooltip press>`: a tap opens it, since a finger has no hover. Only a row whose title
and sentence leave a real question gets one, like how an export differs from a
backup. What an action costs is said at its confirm, not in a tip as well.

**Every settings row has an icon** (`icon` on `<SettingsRow>`), 18px in `--ink-mute`
in a column of its own, so the titles line up. A row that is about another company's
app wears its mark, or a glyph for what comes across where we have no mark for it.
Where one row is what the page is about and has a state (the AI service, the daily
backup), it leads with `.settings-lead`: a 36px mark in ink, a 22px name, and
`.settings-ok`, a green dot, only while all is well. Rows inside a fold have none.

**Menus and popovers are `<Menu>` and `<Popover>`** (`apps/web/ui/`), on Radix,
which owns focus, arrow keys, Escape and outside clicks. `<Menu>` is a list of
actions and takes its items as data (`label`, `trailing`, `checked`,
`onSelect`, `keepOpen`), so every row is drawn the same way; a checkable item
keeps the menu open to toggle several in a row, and a `keepOpen` item is a
step inside the menu (a space's "Move to…" swaps in its targets) rather than
an action. An item that puts a field where the trigger was (a chat's Rename)
waits for `onClosed`, or the focus Radix hands back to the trigger blurs the
field as it opens. `<Popover>` is for anything else: a
field, a hint, a list you filter. Given a `trigger` it is modal; given an
`anchor` instead it is a combobox's list, which leaves focus in the field —
the endpoint model field's list was an absolute `ul` its accordion clipped to
one row and the next accordion painted over, each patched by a workaround. Both are portaled to `<body>` on `--z-portal`,
above the expanded item, and styled by `.menu`/`.pop` in `primitives.css`. They
replaced three hand-built pickers that had two surfaces, two radii, three row
fills and a z-index that put one of them under its neighbours.

A view may still pass a `className` for genuine layout, the way `.mf-delete`
pins itself right. What it may not do is rebuild the box. (`.chat-more`
restyles it today — debt, not precedent.)

## Deliberate exceptions

Two things sit outside the system on purpose. Don't "fix" them. (Ask was another,
with its own surfaces, leading and shadows, until 2026-12-22; it is now drawn
like every other page.)

- **Content overlays.** Controls, badges and labels that float over user
  imagery or video sit on `--scrim` (`--scrim-hover` when pressed) with a
  `--color-white` glyph — tokens that are the same in both themes, because
  their backdrop is the media, not a themed surface. They were literals that
  had drifted across four alphas, and one used a themed overlay token and paled
  on light. The same holds for `--letterbox` behind media that does not fill
  its frame. `--backdrop` behind a dialog does follow the theme: it is the page
  faded, not a shadow over it.
- **A QR code** is `--color-black` on `--color-white` in both themes, because a
  camera reads dark squares on a light ground.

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
Annotated exceptions carry their reason on the line, such as the floating
Capture pill and the scroll-to-latest pill. Two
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

`test/server/sign-in-page.test.ts` holds the signed-out pages to the same
colours: `apps/server/accounts/pages.ts` carries its own styles, so that the auth
gate needs no exception for hashed assets, and they had drifted.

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
