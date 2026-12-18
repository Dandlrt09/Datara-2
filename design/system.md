# Datara design system — Dark Cockpit

Source of truth: the code. Every value below was re-harvested read-only from the code on 2026-12-11 (the first
harvest was 2026-12-05... no: 2026-12-07, the second the same day, before the grouped-files work, the third on
2026-12-09). This fourth pass follows `300c562` (the shell becomes responsive and the chat gets a drawer). The token
tables were re-matched for the fourth time and still agree with `tokens.ts`/`motion.ts` exactly — that commit did not
touch either file, so nothing in the palette, the type scale, spacing, radius, elevation or motion moved. What changed
is structure: the shell gained a 64px icon rail between 768 and 1023px, a 56px top bar plus an off-canvas 280px drawer
below 768px, and the chat gained a 48px header with its own overlay drawer below 1024px; the Chat route is also
full-bleed now. All of it is recorded in the new `## Responsive shell` section, and the two places that claimed no
screen rendered a top bar (the `topbar-height` row and the Responsive bullet) were corrected. Every line number cited
in that section was read from the working tree in this pass; line numbers for earlier rules are carried over and rot
as the file grows.

Fifth pass, 18/12/2026, after `afb609f` (release 0.2.7). The token tables did **not** move: `web/src/design/tokens.ts`
last changed on 04/12/2026 (`cbf2cf5`), before the fourth pass, and the `:root` block of `global.css` still declares the
same 41 custom properties. What changed is component CSS: nine commits between the fourth pass and this one added six
class families the earlier passes never saw — dialogs (`.d-dialog*`, `.d-btn-danger-solid`), the access wall
(`.d-wall*`), the profile console (`.d-profile-*`), the consumption chart (`.d-usage-*`), the analysis wizard
(`.d-wizard*`) and the tour rail (`.d-tour*`). They are documented under `## Components` below. One bullet was wrong
and is corrected here: **Auth screens** claimed the entry family "share the tokens"; it does not. Every entry surface
still carries legacy inline styles with its own literal red (`#c62828`), which is why the family is named in the same
bullet as the un-repainted frontier rather than as a system member. `design/system.html` renders tokens and core
components only and stays accurate through this pass, because no value it draws moved.

The
harvest reads `web/src/design/tokens.ts` (visual), `web/src/design/motion.ts` (temporal),
`web/src/design/plotlyTheme.ts` (chart chrome) and `web/src/styles/global.css`
(the CSS custom-property mirror and the shared `.d-*` classes). The lineage is
the Stitch project **"Datara 2"** (`projects/3486248253496782987`), design
system *Dark Cockpit* (theme `DARK`); T1 copied that system into the code, and
this document follows the code from now on.

North star: *calm cockpit for data*. The data is the protagonist and the chrome
recedes. Hierarchy is built from opacity tiers of white, never from adding
colors. One accent only: electric blue `#2E7DFF`.

Rows marked **added by the repaint** do not exist in Stitch yet; they were added
because the maintainer asked for a product that feels alive (motion) or because
the code needs a level Stitch does not name (sunken surfaces, tinted status
backgrounds). Everything else is a direct copy of the Stitch system.

## Foundation

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `bg-base` | `#0A0B0D` | App background. Near black, never pure `#000` | `web/src/design/tokens.ts` · `palette.bgBase` |
| `surface-sunken` | `#0d0e10` | Recessed wells: code blocks, previews | `web/src/design/tokens.ts` · `palette.surfaceSunken` |
| `surface` | `#101216` | Cards, sidebar, inputs, assistant message | `web/src/design/tokens.ts` · `palette.surface` |
| `surface-raised` | `#16181D` | Hover states, elevated cards, modal base | `web/src/design/tokens.ts` · `palette.surfaceRaised` |
| `ink` | `#E6E8EC` | Primary text | `web/src/design/tokens.ts` · `palette.ink` |
| `ink-dim` | `#9AA0AA` | Secondary text | `web/src/design/tokens.ts` · `palette.inkDim` |
| `ink-faint` | `#6B7280` | Tertiary text, disabled (**added by the repaint**) | `web/src/design/tokens.ts` · `palette.inkFaint` |
| `accent` | `#2E7DFF` | CTAs, active nav item, links, focus ring, brand. Nothing else | `web/src/design/tokens.ts` · `palette.accent` |
| `on-accent` | `#FFFFFF` | Text and icons rendered on the accent fill | `web/src/design/tokens.ts` · `palette.onAccent` |
| `accent-soft` | `#afc6ff` | Accent text on dark, links at small sizes (Stitch calls it `primary`) | `web/src/design/tokens.ts` · `palette.accentSoft` |
| `accent-subtle` | `rgba(46, 125, 255, 0.08)` | Active nav background, selection tint | `web/src/design/tokens.ts` · `palette.accentSubtle` |
| `accent-focus-ring` | `rgba(46, 125, 255, 0.25)` | 2px focus ring around focused controls | `web/src/design/tokens.ts` · `palette.accentFocusRing` |

## Status

Muted, small areas only. Never used to decorate chrome.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `success` | `#3FB68B` | Confirmation, saved state | `web/src/design/tokens.ts` · `palette.success` |
| `warning` | `#D9A03F` | Non-blocking notice | `web/src/design/tokens.ts` · `palette.warning` |
| `error` | `#E5625E` | Failure border, retryable error surface | `web/src/design/tokens.ts` · `palette.error` |
| `error-text` | `#ffb4ab` | Error heading on dark | `web/src/design/tokens.ts` · `palette.errorText` |
| `error-surface` | `rgba(229, 98, 94, 0.10)` | Error card background tint (**added by the repaint**) | `web/src/design/tokens.ts` · `palette.errorSurface` |
| `warning-text` | `#D9A03F` | Warning heading on dark | `web/src/design/tokens.ts` · `palette.warningText` |
| `warning-surface` | `rgba(217, 160, 63, 0.10)` | Warning card background tint (**added by the repaint**) | `web/src/design/tokens.ts` · `palette.warningSurface` |
| `info` | `#2E7DFF` | Informational card border — the accent, there is no second blue | `web/src/design/tokens.ts` · `palette.info` |
| `info-text` | `#afc6ff` | Informational heading on dark | `web/src/design/tokens.ts` · `palette.infoText` |
| `info-surface` | `rgba(46, 125, 255, 0.08)` | Informational card background tint | `web/src/design/tokens.ts` · `palette.infoSurface` |

## Borders and data hairlines

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `border-subtle` | `rgba(255, 255, 255, 0.08)` | Default 1px border of every card, input, table row | `web/src/design/tokens.ts` · `palette.borderSubtle` |
| `border-hover` | `rgba(255, 255, 255, 0.12)` | Border on hover | `web/src/design/tokens.ts` · `palette.borderHover` |
| `border-glass` | `rgba(255, 255, 255, 0.10)` | 1px border of glass surfaces | `web/src/design/tokens.ts` · `palette.borderGlass` |
| `gridline` | `rgba(255, 255, 255, 0.06)` | Chart gridlines, table separators | `web/src/design/tokens.ts` · `palette.gridline` |

## Typography

Inter everywhere; JetBrains Mono for anything numeric or machine-made (code, file names, model IDs, table numerals).
Neither font is bundled or fetched today: the stacks resolve to the platform's system font when the family is not
installed, so the app never waits on a network request. Bundling the woff2 files is a separate, costed decision.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `font-sans` | `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | All UI text | `web/src/design/tokens.ts` · `font.sans` |
| `font-mono` | `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace` | Code, numerals, file names | `web/src/design/tokens.ts` · `font.mono` |
| `text-display` | `36px / 44px, 500, -0.02em` | Landing hero, empty-state headline | `web/src/design/tokens.ts` · `text.display` |
| `text-h1` | `28px / 36px, 500, -0.02em` | Page title | `web/src/design/tokens.ts` · `text.h1` |
| `text-h1-mobile` | `24px / 32px, 500, -0.02em` | Page title under 768px | `web/src/design/tokens.ts` · `text.h1Mobile` |
| `text-h2` | `20px / 28px, 500, -0.01em` | Section heading, card title | `web/src/design/tokens.ts` · `text.h2` |
| `text-h3` | `16px / 24px, 500, -0.01em` | Subsection, dialog title | `web/src/design/tokens.ts` · `text.h3` |
| `text-body-lg` | `16px / 26px, 400` | Long-form reading (markdown answers) | `web/src/design/tokens.ts` · `text.bodyLg` |
| `text-body` | `14px / 22.4px, 400` | Default UI text | `web/src/design/tokens.ts` · `text.body` |
| `text-body-sm` | `13px / 20px, 400` | Secondary UI text, table cells | `web/src/design/tokens.ts` · `text.bodySm` |
| `text-eyebrow` | `12px / 16px, 500, +0.04em` | Uppercase labels, table headers | `web/src/design/tokens.ts` · `text.eyebrow` |
| `text-code` | `13px / 18px, 400` | Executed code, preformatted output | `web/src/design/tokens.ts` · `text.code` |
| `text-numeral` | `13px / 18px, 500` | Table numerals, metrics | `web/src/design/tokens.ts` · `text.numeral` |

`text.body` carries its `lineHeight` with the unit on purpose (`"22.4px"`). A bare `22.4` in CSS is a *multiplier* of
the font size, not a pixel value: React forwards the number untouched and the line becomes 313.6px tall. `tokens.test.ts`
pins the unit, and `darkCockpitSurfaces.test.ts` sweeps for unitless values.

Accent-colored text never goes below 14px semibold: `#2E7DFF` on `#0A0B0D` is ~4.9:1, which passes AA for normal text
only. Smaller labels use `ink`. `ink-faint` is 3.9–4.5:1 depending on the surface, so the system reserves it for
disabled state and never uses it at 14px or less for body copy.

## Spacing

The Dark Cockpit grid is 4px. `space` is the scale new work uses; `spacing` (below, under Legacy aliases) is the legacy
px scale still consumed by pre-repaint surfaces and is retired as each surface migrates.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `space-xs` | `4px` | Icon-to-label gaps | `web/src/design/tokens.ts` · `space.xs` |
| `space-sm` | `8px` | Control padding, tight stacks | `web/src/design/tokens.ts` · `space.sm` |
| `space-md` | `12px` | Card inner padding, form rows | `web/src/design/tokens.ts` · `space.md` |
| `space-lg` | `16px` | Card padding, section gaps | `web/src/design/tokens.ts` · `space.lg` |
| `space-xl` | `20px` | Card padding (roomy) | `web/src/design/tokens.ts` · `space.xl` |
| `gutter` | `16px` | Gap between adjacent cards | `web/src/design/tokens.ts` · `space.gutter` |
| `gutter-lg` | `24px` | Gap between card groups | `web/src/design/tokens.ts` · `space.gutterLg` |
| `margin` | `16px` | Content canvas edge padding | `web/src/design/tokens.ts` · `space.margin` |
| `margin-md` | `24px` | Content canvas edge padding (wide) | `web/src/design/tokens.ts` · `space.marginMd` |
| `margin-lg` | `32px` | Content canvas edge padding (hero) | `web/src/design/tokens.ts` · `space.marginLg` |
| `content-max` | `760px` | Chat column max width, centered | `web/src/design/tokens.ts` · `layout.contentMaxWidth` |
| `sidebar-width` | `240px` | Fixed left sidebar at ≥1024px | `web/src/design/tokens.ts` · `layout.sidebarWidth` |
| `rail-width` | `64px` | Icon rail between 768px and 1023px | `web/src/design/tokens.ts` · `layout.railWidth` |
| `topbar-height` | `56px` | The mobile top bar, rendered only below 768px (`global.css:459`, `:548-556`) | `web/src/design/tokens.ts` · `layout.topbarHeight` |
| `breakpoint-mobile` | `768px` | Below this the sidebar becomes an off-canvas drawer | `web/src/design/tokens.ts` · `layout.breakpoint.mobile` |
| `breakpoint-desktop` | `1024px` | From this width the sidebar shows full labels | `web/src/design/tokens.ts` · `layout.breakpoint.desktop` |

The CSS mirror in `web/src/styles/global.css` exposes the shell measurements as `--d-sidebar-width`, `--d-rail-width`,
`--d-topbar-height` and `--d-content-max`.

## Radius

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `radius-sm` | `4px` | Chips, badges, tiny controls | `web/src/design/tokens.ts` · `radius.sm` |
| `radius-md` | `8px` | Controls: buttons, inputs, nav items | `web/src/design/tokens.ts` · `radius.md` |
| `radius-card` | `10px` | Cards and panels | `web/src/design/tokens.ts` · `radius.card` |
| `radius-lg` | `12px` | Modals, glass surfaces, message groups | `web/src/design/tokens.ts` · `radius.lg` |
| `radius-xl` | `16px` | Large containers, artboards | `web/src/design/tokens.ts` · `radius.xl` |
| `radius-pill` | `9999px` | Pills, avatars, toggles | `web/src/design/tokens.ts` · `radius.pill` |

## Elevation

Dark Cockpit separates layers with borders and surface values, not with drop shadows. Two shadow tokens exist only
for surfaces that genuinely float above the app and must detach from it.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `shadow-sm` | `0 1px 2px rgba(0, 0, 0, 0.4)` | Popover, tooltip (**added by the repaint**) | `web/src/design/tokens.ts` · `elevation.sm` |
| `shadow-lg` | `0 12px 32px rgba(0, 0, 0, 0.55)` | Modal, command palette (**added by the repaint**) | `web/src/design/tokens.ts` · `elevation.lg` |

## Glass

Accent only, never on data. Allowed on modals, command palette, toasts and the streaming "thinking" indicator.
Recipe: `surface-raised` at 75% opacity, `backdrop-filter: blur(20px)`, 1px `border-glass`, radius 12px.
Forbidden on tables, charts, chat content and forms.

| Token | Value | Source |
| --- | --- | --- |
| `glass-fill` | `rgba(22, 24, 29, 0.75)` | `web/src/design/tokens.ts` · `glass.fill` |
| `glass-blur` | `blur(20px)` | `web/src/design/tokens.ts` · `glass.blur` |

## Motion

**Added by the repaint.** Stitch's DESIGN.md says nothing about motion; the maintainer asked for a product that
"tenga animaciones y que se sienta vivo". This layer is the contract for that, and every rule respects
`prefers-reduced-motion: reduce` by collapsing to the final state with no travel.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `duration-instant` | `0ms` | Reduced-motion collapse, non-animated swaps | `web/src/design/motion.ts` · `duration.instant` |
| `duration-fast` | `120ms` | Hover, focus, color and opacity changes | `web/src/design/motion.ts` · `duration.fast` |
| `duration-base` | `180ms` | Enter/leave of small elements, nav transitions | `web/src/design/motion.ts` · `duration.base` |
| `duration-slow` | `280ms` | Panels, modals, drawers, route transitions | `web/src/design/motion.ts` · `duration.slow` |
| `duration-slower` | `420ms` | Chart and table reveal, onboarding steps | `web/src/design/motion.ts` · `duration.slower` |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Default for anything that moves | `web/src/design/motion.ts` · `easing.standard` |
| `ease-decelerate` | `cubic-bezier(0, 0, 0.2, 1)` | Entering the screen | `web/src/design/motion.ts` · `easing.decelerate` |
| `ease-accelerate` | `cubic-bezier(0.4, 0, 1, 1)` | Leaving the screen | `web/src/design/motion.ts` · `easing.accelerate` |
| `ease-overshoot` | `cubic-bezier(0.34, 1.2, 0.64, 1)` | Attention: a value just landed | `web/src/design/motion.ts` · `easing.overshoot` |
| `shift-sm` | `4px` | Smallest travel of an entering element | `web/src/design/motion.ts` · `shift.sm` |
| `shift-md` | `8px` | Default travel | `web/src/design/motion.ts` · `shift.md` |
| `shift-lg` | `16px` | Hero or panel travel | `web/src/design/motion.ts` · `shift.lg` |

`motion.ts` also exposes `transition(property, { durationMs, easingValue, delayMs })`, the helper inline-styled surfaces
use so no call site hand-writes a duration. The CSS mirror lives in `web/src/styles/global.css`: `--d-duration-*`,
`--d-ease-*`, `--d-shift-*` and the composite `--d-transition-control`, plus the keyframes `d-fade-in`, `d-rise`,
`d-rise-sm`, `d-scale-in`, `d-pulse` (the only loop), `d-shimmer`, `d-row-in` (a table row arriving once, 4px from
below, `global.css:219`) and `d-dialog-in` (a dialog settling into place: `shift-md` travel plus `scale(0.98)`,
`global.css:231`). The `.d-stagger` utility delays direct children 60ms apart, up to ten; the Files table staggers
its first six rows 0/60/120/180/240/300ms (`global.css:1620-1629`).

The `@media (prefers-reduced-motion: reduce)` block (`web/src/styles/global.css:442-453`) is the mechanical
guarantee of this section's reduced-motion rule: it collapses every `animation-duration` and `transition-duration`
to `0.01ms` (not `none`, so `animationend` still fires for a flow that sequences on that event), zeroes every
delay and iteration count, and sets `scroll-behavior: auto`.

Rules of motion:

1. Motion explains a change of state. It never decorates an idle surface and never loops.
2. Enter is faster than leave on the way out and slower on the way in: content decelerates into place.
3. One thing moves at a time per region. Streaming indicators pulse; they do not slide.
4. Never animate `width`, `height`, `top` or `left`: animate `transform` and `opacity` only.
5. Data never animates for spectacle: a chart reveals once, a table staggers once, and then it is still.

## Components

- **Buttons** (`web/src/styles/global.css` · `.d-btn`): primary is accent fill with `on-accent` text, radius 8px;
  secondary is `surface-raised` plus `border-subtle`; ghost is transparent with `ink-dim` and becomes `ink` on hover.
  Disabled keeps the raised fill and `ink-dim` text — never `ink-faint` — plus `cursor: not-allowed`.
- **Inputs** (`.d-input`): `surface-raised` fill, 1px `border-subtle`; focus is an accent border plus the global 2px
  `accent-focus-ring`.
- **Selects** (`.d-select` plus `.d-select-wrap` / `.d-select-wrap-inline` / `.d-select-chev`): opt-in cockpit skin for
  the privacy and sheet controls. The wrapper positions the system chevron over the native control; `.d-select` owns the
  border, hover and focus states. Without the opt-in, components render the historical bare `<select>`.
- **Files table** (`.d-files-table`, source `:1553-1746`): the Archivos screen's table. There is **no** generic
  `.d-table` class in the CSS — the old **Tables** bullet named a phantom control. The real table is `table-layout:
  fixed` with a six-column `<colgroup>`, a sticky `th` on `bg-base`, 12px uppercase 500 `+0.04em` in `ink-dim`, mono
  tabular numerals, no zebra stripes (1px `gridline` row borders only), row hover `surface-raised`, and a one-shot
  `d-row-in` reveal staggered 60ms per row. The whole family — wrapper, `<colgroup>`, cell helpers and the size cell
  — is detailed under **Files table family** below. Source range `:1553-1996` after the grouped rows landed.
- **Files tool row** (`.d-tool-row`, `.d-tool-label`, `.d-tool-hide`, `global.css:1410-1452`): one flex row above the
  grouped table, `--d-shift-lg` gap, no bottom hairline. Label is `Ver sesión:` at 14px `--d-ink`, wrapping never.
  The dropdown is a `.d-select` inside a `.d-select-wrap-inline` wearing the shared skin: `flex: 1`,
  `min-width: 220px`, `max-width: 360px`, first option `Todas` and one option per session title. To its far right,
  pushed by `.d-tool-hide` (`margin-left: auto`), sits the `Ocultar todo` control — a `.d-btn .d-btn-secondary` that
  renders only when more than one group is visible and stays `disabled` while no group is expanded. Choosing `Todas`
  resets the expanded state to the default (the most recent group open, the rest closed), so the previous filter's
  disclosure state cannot leak into the next one. The whole row is not rendered when there are no sessions: there is
  nothing to filter and nothing to collapse. The old `.d-toolbar`, `.d-field`, `.d-radios` and `.d-radio` classes are
  gone from the CSS: do not cite them.
- **Upload destination** (`.d-drop-dest`, `global.css:1442-1451`): `Subir a:` moved inside the dropzone, where the
  upload happens, with its own `.d-select-wrap-inline` at `min-width: 200px`. A control whose default is `Todas`
  cannot be the destination of an upload, so it may not live in the shared tool row.
- **Charts** (`web/src/design/plotlyTheme.ts`): transparent paper and plot background, `gridline` grid, mono 11px tick
  labels, `ink-dim` axes in the sans stack, themed hover tooltip and modebar. The figure always wins on anything it
  declares; the theme supplies defaults only. No `colorway`: the system has no multi-series ramp and shipping one would
  invent a color.
- **Cards** (`.card` / `ErrorCard`): `surface`, radius 10px, 1px `border-subtle`, padding 16–20px. Error and warning
  cards sit on the `error-surface` / `warning-surface` tints with their matching border.
- **Left sidebar** (`.d-shell`, `.d-shell-nav`, `.d-nav-item`): 240px, `surface`, full height, fixed. Wordmark on top;
  nav (Chat, Archivos, Historial, Ajustes) with exactly one active item (accent text on `accent-subtle` background);
  user block at the bottom. Icons 20px stroke, always with labels.
- **Chat** (`.d-chat-column`, `.d-chats`, `.d-composer`): conversation column max-width 760px centered; session bar
  260px on the left; composer row shared with the artifact tools.
- **Composer row** (`.d-composer-row`, `.d-composer-trigger`, `global.css:656`/`:664`): the flex row (8px gap,
  `content-max` 760px centred) shared by the chat composer and the artifact tools; the trigger is a 36px pill on
  `surface-raised` whose `+` rotates 45° into an `x` while `aria-expanded="true"`.
- **Shell main region** (`.d-shell-main`, `global.css:425`): flex-fills the shell beside the 240px sidebar,
  `overflow: auto` with 24px padding — the content canvas the data screens live in.
- **Row menu trigger** (`.d-icon-btn-row`, `global.css:581`): the always-visible variant of `.d-icon-btn` (which
  starts at `opacity: 0` until the container hovers). It keeps the shared chrome and only deviates on visibility,
  with a 24×24 minimum target (WCAG 2.2 SC 2.5.8), so a row's ⋮ menu stays reachable by touch and keyboard.
- **Artifacts** (`.d-artifact-overlay`, `.d-artifact-scrim`, `.d-artifact-dialog`): full-width dialog over a flat 40%
  black scrim, radius 10px and `shadow-lg`; never glass over data.
- **Crossing panel** (`.d-crossing*`): the quiet one-row bar, the step list with one active decision, the Venn join
  choices, and the result bar (one `success` segment plus muted segments) above the `role="status"` sentence.
- **Dialogs** (`.d-dialog-scrim`, `.d-dialog`, `global.css:2346-2416`): one scrim at `rgba(10, 11, 13, 0.72)`, a
  420px `surface-raised` panel, radius 12px, `shadow-lg`, entering on `d-dialog-in`. Text roles are `.d-dialog-title`
  (16px/24px 500), `.d-dialog-message` (`ink-dim`), `.d-dialog-label` (13px/20px `ink-dim`, the stacked field label).
  Two error roles, never merged: `.d-dialog-warning` states what a destructive action takes, `.d-dialog-error` reports
  that it failed — both in `error-text`. `.d-dialog-actions` is a right-aligned flex row. The destructive confirm is
  `.d-btn-danger-solid`: `error-surface` fill, `error` border, `error-text` label — the error family in a small area,
  never the accent.
- **Access wall** (`.d-wall*`, `global.css:2849-2950`): the full-viewport interstitial (deletion countdown, mandatory
  lock). `bg-base` behind a centred 560px panel on `surface`, radius 14px, a 40×40 `d-wall-seal` on `error-surface`,
  a 24px/32px title, a `.d-wall-deadline` chip in the warning family (mono 13px, left rule 2px `warning`), body at
  52ch, and a vertical stack of full-width `.d-wall-btn` actions. Errors land in `.d-wall-error`.
- **Profile console** (`.d-profile-*`, `global.css:2717-2770`): the instrument strip is a 3-column grid on `surface`
  with `gridline` hairlines between cells; the console is `264px` index plus content, 20px gap, the index sticky on
  `surface`; `.d-profile-field` is the board's 200px label column plus content, separated by `gridline` rows.
- **Usage chart** (`.d-usage-*`, `global.css:2436-2700`): month columns sized by `--d-usage-cols` so the chart
  proportions to the months it has instead of stretching; the known bar is `accent`, the unread-limit column is the
  hatched `surface-raised`/`surface` stripe with no fill, and the legend swatches repeat the same three shapes. Values
  are mono; the totals line keeps key, value and delta on one baseline.
- **Analysis wizard** (`.d-wizard*`, `global.css:2969-3220`): full-height frame with 32px padding around a
  `surface` sheet on radius 16px, split into a 232px `surface-sunken` rail and the body. The rail carries an eyebrow,
  numbered steps (`.d-wizard-step-num`), titles, sub-lines and the uploaded file card (`.d-wizard-file-card` with
  `.d-wizard-file-ok`); the body carries one `h1`, a lede, the step body, and a fixed `.d-wizard-actions` row with a
  `.d-wizard-spacer`. This is the inline sheet direction (C) the code ships; the floating modal it replaced is gone.
- **Tour rail** (`.d-tour*`, `global.css:3545-3800`): a 340px `surface-raised` panel pinned top-right on radius 12px
  with `shadow-lg`, over a `.d-tour-scrim`. It holds an eyebrow, title, close button, the numbered step list, a
  `.d-tour-focus` block, and a foot with a `.d-tour-spacer` plus `.d-tour-btn--primary` / `--ghost`. It is a rail, not
  a floating card anchored to a control.
- **Content canvas**: data screens (tables) use the full width; the chat column is capped at 760px.
- **Entry surfaces** (login, register, first run, data folder, lock step, recovery, terms): **not in the system yet.**
  None of them has an artboard and none imports `tokens.ts` (`LockStepScreen` is the closest and still wraps its token
  values in 13 inline styles). They center a card on `bg-base` with a `#c62828` error literal and no `<768` layout, and
  they sit outside the zero-hex guard. The rule for new work therefore stands as a target, not a description: entry
  surfaces render **without the shell**, one centred card on `bg-base` at the system's card metrics, using
  `error-text` / `error-surface` for failure instead of a new red, and reflowing at `layout.breakpoint.mobile`. The
  `design/entrada/` front is the one that moves them in.
- **Responsive (desktop-first)**: ≥1024px full 240px sidebar; 768–1023px 64px icon rail with tooltips; <768px a
  56px top bar over an off-canvas 280px drawer. The chat adds its own breakpoint at 1024px. Full detail in
  `## Responsive shell` below. Tables scroll horizontally inside their card: below 1440px the Files table's wrapper
  (`.d-files-table-scroll`) switches to `overflow-x: auto` (`global.css:1887-1890`), so the 1152px table only clips
  horizontally where it genuinely overflows; at 1440 and up the wrapper is `overflow: visible` so it cannot cut the
  last row's menu.

## Responsive shell

Harvested from `web/src/styles/global.css:343-780` after `300c562`. The shell is desktop-first: the base rules in the
stylesheet are the ≥1024px layout and every narrower state is a `@media` override, so a screen that never adds a rule
keeps working at 1024 and up. There are exactly five media queries in the file: `min-width: 768px and max-width:
1023px` (`:504`, the rail), `max-width: 767px` (`:548`, the mobile drawer), `prefers-reduced-motion: reduce` (`:615`),
`max-width: 1023px` (`:751`, the chat drawer) and `max-width: 1439px` (`:1887`, the Files table scroll).

| Breakpoint | Shell | Navigation | Chat |
| --- | --- | --- | --- |
| ≥1024px | 240px fixed sidebar (`--d-sidebar-width`) | Nav items with icon plus label; wordmark visible | 260px session column inside the flex layout; no header |
| 768–1023px | 64px icon rail (`--d-rail-width`) | Labels and wordmark leave; every item keeps `aria-label` plus `title`; the wordmark collapses to the brand dot | 48px chat header plus the session column as an overlay drawer |
| <768px | 56px top bar (`--d-topbar-height`) over an off-canvas 280px drawer | Hamburger in the top bar; drawer slides over a 40% black scrim | Same drawer as above, inside the narrower viewport |

- **Brand mark** (`global.css:343-352`): `.d-brand-dot` is an 8px accent circle, `display: none` until the rail or the
  mobile drawer shows it. `.d-brand-word` is hidden on the rail. Two marks, one wordmark: the dot is the brand at the
  widths where a word would not fit.
- **Nav label** (`global.css:354-356`): `.d-nav-label` is `inline` by default and `display: none` on the rail. The name
  survives in `aria-label` and `title`, so the rail is a visual collapse, never an accessibility one.
- **Rail** (`global.css:504-547`): `.d-shell-nav` becomes 64px wide, `padding: 16px 0`, centred; `.d-brand` drops its
  padding and centres; `.d-nav-item` becomes a 40×40 centred square with `gap: 0`; the user block centres and drops
  `.d-user-lines`. The 40×40 target is what keeps the rail touch-reachable (WCAG 2.2 SC 2.5.8).
- **Mobile top bar** (`.d-topbar`, `global.css:459-494`): `display: none` in the base rules, `display: flex` below
  768px. 56px tall, `--d-surface` fill, `border-subtle` bottom border, 12px side padding. `.d-topbar-trigger` is a
  40×40 transparent 8px-radius button that turns `--d-surface-raised` with `--d-ink` on hover, holding one 20px icon;
  `.d-topbar-brand` is the wordmark at 18px 500 `-0.01em`.
- **Nav drawer** (`global.css:548-614`): `.d-shell` turns `flex-direction: column`; `.d-shell-nav` becomes
  `position: fixed` under the top bar, 280px wide, `translateX(-100%)` and `visibility: hidden`. Opening is a
  `data-open="true"` attribute, not a second class: it moves to `translateX(0)` with `--d-duration-base` and
  `--d-ease-standard`, and the `visibility` half waits out the duration so the panel does not vanish mid-slide. The
  drawer is `z-index: 60` over a `.d-nav-scrim` at 55 — a real `<button>` covering everything under the top bar, 40%
  black, so the scrim closes the drawer and also catches the tap on its own. Under 768px the brand dot shows even
  though the wordmark is not on the top bar.
- **Full-bleed chat** (`.d-shell-main--full`, `global.css:454-457`): `padding: 0`. The 24px frame on `.d-shell-main`
  (`:425`) is the data surfaces' canvas; the chat route opts out of it, which is why Archivos, Historial and Ajustes
  keep the frame and Chat does not. Below 1024px this is what lets the chat header sit flush under the shell edges.
- **Chat layout** (`.d-chat-layout` / `.d-chat-main`, `global.css:644-656`): a `position: relative` flex row filling the
  height; `.d-chat-main` is `flex: 1` with `min-width: 0` so a long message can shrink instead of forcing the column
  wide. Under 1024px the layout turns `flex-direction: column` and `.d-chat-main` gets `min-height: 0`, the flexbox rule
  that lets a column child scroll.
- **Chat header** (`.d-chat-head`, `global.css:658-660` and `:751-764`): `display: none` at 1024 and up, a 48px flex
  row with a `border-subtle` bottom edge below it. It carries `.d-chats-toggle` (the `Chats` trigger, 36px pill on
  `--d-surface-raised`, 13px, `aria-expanded` mirrored into a hover/active state from `:692-695`) and
  `.d-chat-head-title`, the active session's name. This is the only chat chrome that exists at narrow widths, so the
  conversation keeps its whole height.
- **Chat drawer** (`.d-chats`, `global.css:751-780`): below 1024px the session column detaches into
  `position: absolute` under the 48px header, `translateX(-100%)` plus `visibility: hidden`, `z-index: 30`, and it
  borrows `--d-elevation`'s large shadow verbatim (`0 12px 32px rgba(0,0,0,0.55)`) because it genuinely floats. Opening
  is again `data-open="true"`. `.d-chats-scrim` (`z-index: 29`, same 40% black) sits between drawer and conversation.
  Because the drawer floats instead of pushing, opening it cannot reflow the messages — that is the whole point of the
  behaviour change, not a detail.
- **Drawer head** (`.d-chats-head`, `.d-chats-close`, `global.css:662-664`, `:715-750`): a space-between row with the
  `Chats` title at 13px 500 `--d-ink` and a 24×24 close button (16px icon) that turns `--d-surface-raised` on hover.
  The drawer needs its own close affordance because the trigger that opened it is behind the drawer.

Two rules for new artboards: a narrow board is not a shrunken desktop board — it is the drawer state, with the scrim
behind it and the trigger visible in the header. And nothing in this section animates `width`, `height`, `top` or
`left`: the slides are `transform` plus `visibility`, which is what the Motion section demands.

## Files table family

The Archivos screen's table, harvested from `web/src/styles/global.css:1553-1996`. It is not a generic `.d-table`
(that class does not exist); every rule below is the code.

- **Wrapper `.d-files-table-scroll`** (`:1553-1560`): `overflow: visible`; `overflow-x: auto` only under
  `@media (max-width: 1439px)`. Clipping the block axis would cut the last row's menu, so the base wrapper does not
  clip and the scroll comes back only where the table actually overflows.
- **Table `.d-files-table`** (`:1565-1569`): `width: 100%`, `border-collapse: collapse`, `table-layout: fixed`.
- **`<colgroup>` widths** (`:1581-1586`): six decided columns summing 1152px — the room a 240px sidebar plus 24px
  page padding leave at a 1440 viewport, so the table fits with no horizontal scroll. 210/108/96/122/159/457. The
  grouped view retires the Session lane (`:1569` keeps the 159px column for any non-grouped render) and
  `col.d-files-col-nombre-wide` (`:1575`) widens Nombre to 369px: 369/108/96/122/457 = 1152px, still no scroll.
- **Sticky `th`** (`:1588-1602`): `position: sticky; top: 0`, background `--d-bg-base`, `padding: --d-shift-md
  --d-shift-sm`, `--d-border-subtle` bottom border, 12px / 500 / `+0.04em` uppercase in `--d-ink-dim`, `white-space:
  nowrap`.
- **`td`** (`:1604-1613`): `padding: 12px --d-shift-sm`, `--d-gridline` bottom border, `vertical-align: middle`, a
  `background-color` transition on `--d-duration-fast`; the last row drops its bottom border (`:1610-1613`).
- **Row hover** (`:1615-1617`): `--d-surface-raised` on every `td`. No zebra stripes.
- **Row reveal** (`:1620-1629`): `d-row-in` once per row, staggered 0/60/120/180/240/300ms for the first six rows (the
  sixth onward all sit at 300ms; there is no further stagger).
- **`.d-files-num`** (`:1631-1634`): `--d-font-mono` with `font-variant-numeric: tabular-nums`, the numeric lanes.
- **`.d-files-name`** (`:1714-1718`): mono 13px `--d-ink`.
- **`.d-files-dash`** (`:1720-1722`): `--d-ink-faint`, the missing-value mark.
- **`.d-files-format`** (`:1724-1736`): inline-flex, 6px gap, a 14px stroke svg in `--d-ink-dim` plus the format label.
- **`.d-files-chip`** (`:1738-1746`): the small warning-family "Sin perfil" marker — 2px 6px padding, radius 4px,
  `--d-warning` border, `--d-warning-surface` fill, `--d-warning-text`, 12px 500.
- **`.d-sr-only`** (`:1702-1712`): the screen-reader-only helper (1px clip technique), added for the size cell.

### Grouped rows

One `<tbody>` per session group (`global.css:1919-1996`). The header is a real `<button>` inside its own row, not a
styled `tr`: a `tr` cannot carry `aria-expanded`, and a div would lose the keyboard.

- **Header row `.d-files-group-row`** (`:1926-1937`): `--d-surface` on every `td`, `10px --d-shift-md` padding, and a
  `--d-gridline` bottom border that survives the shared `tbody tr:last-child` rule, which would otherwise strip the
  separator between a header and its own files (same specificity, so source order decides). Row hover keeps
  `--d-surface`: a header is not a data row and must not light up like one.
- **`.d-files-group-head`** (`:1939-1962`): inline-flex, `--d-shift-md` gap, 13px 500 `--d-ink`, transparent fill,
  radius 6px, `--d-surface-raised` on hover and the 2px `--d-accent-focus-ring` outline on focus. It is the whole
  disclosure target, so the chevron is never the only thing to hit.
- **Chevron** (`:1964-1974`): 14px `--d-ink-dim`, rotated `-90deg` while `aria-expanded="false"`, transitioning
  `transform` on `--d-duration-fast` with `--d-ease-standard`. Rotation, never a swap of two icons.
- **`.d-files-group-count`** (`:1976-1981`): `--d-font-mono` at 12px 400 in `--d-ink-dim`. The count reads
  `3 archivos` in the accessible name; the mono face is what makes two counts comparable at a glance.
- **`.d-files-group-note`** and **`.d-files-group-status`** (`:1983-1996`): 12px and 13px `--d-ink-dim`; the status
  line carries an inline `.d-btn` with a `--d-shift-md` left margin for the empty-group and error cases, so a group
  that failed says so in the row instead of vanishing.

### Size cell

`.d-files-size-cell` is **block flow**, not a flex container (`min-width: 0`, `global.css:1652-1654`). A `<td>` with
`display: flex` leaves the table layout: Chromium wraps it in an anonymous table-cell that is as tall as the row,
while the flex box keeps only its own content height, and the gap between the two has no background — a row taller
than its content (any row with an opened Perfil/Hojas panel) showed the page background as a black band. The
comment at `global.css:1636-1651` records it. The cell is centred by the table cell's `vertical-align: middle`
(`global.css:1610`); `.d-files-size-limit` and `.d-files-size-bar` each carry `margin-top: 5px`
(`global.css:1661-1668`, `:1671-1679`) instead of the flex `gap` the layout used to provide. The bar track is
`--d-gridline`, the fill is `--d-accent` with `min-width: 2px` (`global.css:1681-1691`), and the unread-limit state
is the hatched `repeating-linear-gradient(90deg, --d-ink-faint 0 3px, transparent 3px 9px)` with no fill
(`global.css:1693-1703`). The number stays the primary reading; the bar is `aria-hidden` and the cell's
screen-reader text carries the two true numbers.

## Legacy aliases

Pre-repaint names still imported by the surfaces the repaint has not reached. Their colour values were remapped to the
palette above in T1 (the whole app flips to dark in one step) but their geometry is byte-identical to before on
purpose: shrinking or growing paddings behind a surface nobody migrated yet is how layouts break unnoticed. The block
shrinks as each surface migrates. Source: `web/src/design/tokens.ts`.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `colors.accent` | `#2E7DFF` | Accent fill (user message bubble) | `web/src/design/tokens.ts` · `colors.accent` |
| `colors.onAccent` | `#FFFFFF` | Text on the accent fill | `web/src/design/tokens.ts` · `colors.onAccent` |
| `colors.surfaceBubble` | `#101216` | Assistant message surface | `web/src/design/tokens.ts` · `colors.surfaceBubble` |
| `colors.surfaceSubtle` | `#0d0e10` | Plain-text artifact preview base | `web/src/design/tokens.ts` · `colors.surfaceSubtle` |
| `colors.textPrimary` | `#E6E8EC` | Body text on dark surfaces | `web/src/design/tokens.ts` · `colors.textPrimary` |
| `colors.textMuted` | `#9AA0AA` | De-emphasized text (token/cost meta line) | `web/src/design/tokens.ts` · `colors.textMuted` |
| `colors.borderLight` | `rgba(255, 255, 255, 0.08)` | Hairline border of artifact previews | `web/src/design/tokens.ts` · `colors.borderLight` |
| `colors.codeSurface` | `#0d0e10` | Executed-code `<pre>` background | `web/src/design/tokens.ts` · `colors.codeSurface` |
| `colors.codeHeaderSurface` | `#16181D` | Code block header strip background | `web/src/design/tokens.ts` · `colors.codeHeaderSurface` |
| `colors.codeBorder` | `rgba(255, 255, 255, 0.08)` | Code block container border | `web/src/design/tokens.ts` · `colors.codeBorder` |
| `colors.codeText` | `#E6E8EC` | Executed-code text colour | `web/src/design/tokens.ts` · `colors.codeText` |
| `colors.codeHeaderText` | `#9AA0AA` | Language label in the code block header | `web/src/design/tokens.ts` · `colors.codeHeaderText` |
| `colors.codeButtonSurface` | `#16181D` | Copy button background (idle) | `web/src/design/tokens.ts` · `colors.codeButtonSurface` |
| `colors.codeButtonSurfaceError` | `rgba(229, 98, 94, 0.15)` | Copy button background (clipboard error state) | `web/src/design/tokens.ts` · `colors.codeButtonSurfaceError` |
| `colors.codeButtonText` | `#E6E8EC` | Copy button label colour | `web/src/design/tokens.ts` · `colors.codeButtonText` |
| `colors.danger` | `#E5625E` | Error card border, retryable failure surfaces | `web/src/design/tokens.ts` · `colors.danger` |
| `colors.dangerText` | `#ffb4ab` | Error card heading | `web/src/design/tokens.ts` · `colors.dangerText` |
| `colors.dangerSurface` | `rgba(229, 98, 94, 0.10)` | Error card background tint | `web/src/design/tokens.ts` · `colors.dangerSurface` |
| `colors.warning` | `#D9A03F` | Warning card border | `web/src/design/tokens.ts` · `colors.warning` |
| `colors.warningText` | `#D9A03F` | Warning card heading | `web/src/design/tokens.ts` · `colors.warningText` |
| `colors.warningSurface` | `rgba(217, 160, 63, 0.10)` | Warning card background tint | `web/src/design/tokens.ts` · `colors.warningSurface` |
| `colors.info` | `#2E7DFF` | Info card border | `web/src/design/tokens.ts` · `colors.info` |
| `colors.infoText` | `#afc6ff` | Info card heading | `web/src/design/tokens.ts` · `colors.infoText` |
| `colors.infoSurface` | `rgba(46, 125, 255, 0.08)` | Info card background tint | `web/src/design/tokens.ts` · `colors.infoSurface` |

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `spacing.none` | `0` | No spacing (resets) | `web/src/design/tokens.ts` · `spacing.none` |
| `spacing.xs` | `2px` | Off-grid legacy step | `web/src/design/tokens.ts` · `spacing.xs` |
| `spacing.sm` | `4px` | Off-grid legacy step | `web/src/design/tokens.ts` · `spacing.sm` |
| `spacing.md` | `8px` | Off-grid legacy step | `web/src/design/tokens.ts` · `spacing.md` |
| `spacing.lg` | `10px` | Off-grid step, preserved from code-header / artifact paddings | `web/src/design/tokens.ts` · `spacing.lg` |
| `spacing.xl` | `12px` | Off-grid legacy step | `web/src/design/tokens.ts` · `spacing.xl` |
| `spacing.xxl` | `16px` | Off-grid legacy step | `web/src/design/tokens.ts` · `spacing.xxl` |

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `typography.fontMono` | `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace` | Monospace stack for executed-code surfaces | `web/src/design/tokens.ts` · `typography.fontMono` |
| `typography.fontSize.xs` | `0.75em` | Meta line, code header label, copy button | `web/src/design/tokens.ts` · `typography.fontSize.xs` |
| `typography.fontSize.sm` | `0.85em` | Code text, plain-text artifact preview | `web/src/design/tokens.ts` · `typography.fontSize.sm` |

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `radii.sm` | `4px` | Small controls (copy button) | `web/src/design/tokens.ts` · `radii.sm` |
| `radii.md` | `6px` | Inline preview panels | `web/src/design/tokens.ts` · `radii.md` |
| `radii.lg` | `8px` | Contained blocks (code block container) | `web/src/design/tokens.ts` · `radii.lg` |
| `radii.xl` | `12px` | Message bubbles | `web/src/design/tokens.ts` · `radii.xl` |

## Voice

Spanish, neutral professional, tuteo. Short and precise, no exclamation marks. Empty states teach one next action.
Guarded by `web/src/__tests__/neutralCopy.test.ts`.
