# Datara design system — Dark Cockpit

Source of truth: Stitch project **"Datara 2"** (`projects/3486248253496782987`), design system *Dark Cockpit*
(theme `DARK`). Every value below originates in that system's `DESIGN.md`; the code mirror is
`web/src/design/tokens.ts` (visual) and `web/src/design/motion.ts` (temporal).

North star: *calm cockpit for data*. The data is the protagonist and the chrome recedes. Hierarchy is built from
opacity tiers of white, never from adding colors. One accent only: electric blue `#2E7DFF`.

Rows marked **added by the repaint** do not exist in Stitch yet; they were added here because the maintainer asked
for a product that feels alive (motion) or because the code needs a level Stitch does not name (sunken surfaces).
Everything else is a direct copy.

## Foundation

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `bg-base` | `#0A0B0D` | App background. Near black, never pure `#000` | Stitch DESIGN.md |
| `surface` | `#101216` | Cards, sidebar, inputs, assistant message | Stitch DESIGN.md |
| `surface-raised` | `#16181D` | Hover states, elevated cards, modal base | Stitch DESIGN.md |
| `surface-sunken` | `#0d0e10` | Recessed wells: code blocks, previews | Stitch `surface-container-lowest` |
| `ink` | `#E6E8EC` | Primary text | Stitch DESIGN.md |
| `ink-dim` | `#9AA0AA` | Secondary text | Stitch DESIGN.md |
| `ink-faint` | `#6B7280` | Tertiary text, disabled (**added by the repaint**) | opacity tier of ink |
| `accent` | `#2E7DFF` | CTAs, active nav item, links, focus ring, brand. Nothing else | Stitch DESIGN.md |
| `on-accent` | `#FFFFFF` | Text and icons rendered on the accent fill | Stitch DESIGN.md |
| `accent-subtle` | `rgba(46, 125, 255, 0.08)` | Active nav background, selection tint | Stitch DESIGN.md |
| `accent-focus-ring` | `rgba(46, 125, 255, 0.25)` | 2px focus ring around focused controls | Stitch DESIGN.md |
| `primary-soft` | `#afc6ff` | Accent text on dark, links at small sizes | Stitch `primary` |

## Status

Muted, small areas only. Never used to decorate chrome.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `success` | `#3FB68B` | Confirmation, saved state | Stitch DESIGN.md |
| `warning` | `#D9A03F` | Non-blocking notice | Stitch DESIGN.md |
| `error` | `#E5625E` | Failure border, retryable error surface | Stitch DESIGN.md |
| `error-text` | `#ffb4ab` | Error heading on dark | Stitch `error` |
| `error-surface` | `rgba(229, 98, 94, 0.10)` | Error card background tint (**added by the repaint**) | opacity tier |
| `warning-text` | `#D9A03F` | Warning heading on dark | Stitch DESIGN.md |
| `warning-surface` | `rgba(217, 160, 63, 0.10)` | Warning card background tint (**added by the repaint**) | opacity tier |
| `info` | `#2E7DFF` | Informational card border — the accent, there is no second blue | Stitch DESIGN.md |
| `info-text` | `#afc6ff` | Informational heading on dark | Stitch `primary` |
| `info-surface` | `rgba(46, 125, 255, 0.08)` | Informational card background tint | Stitch `accent-subtle` |

## Borders and data hairlines

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `border-subtle` | `rgba(255, 255, 255, 0.08)` | Default 1px border of every card, input, table row | Stitch DESIGN.md |
| `border-hover` | `rgba(255, 255, 255, 0.12)` | Border on hover | Stitch DESIGN.md |
| `border-glass` | `rgba(255, 255, 255, 0.10)` | 1px border of glass surfaces | Stitch DESIGN.md |
| `gridline` | `rgba(255, 255, 255, 0.06)` | Chart gridlines, table separators | Stitch DESIGN.md |

## Typography

Inter everywhere; JetBrains Mono for anything numeric or machine-made (code, file names, model IDs, table numerals).
Neither font is bundled or fetched today: the stacks resolve to the platform's system font when the family is not
installed, so the app never waits on a network request. Bundling the woff2 files is a separate, costed decision.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `font-sans` | `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | All UI text | Stitch DESIGN.md |
| `font-mono` | `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace` | Code, numerals, file names | Stitch DESIGN.md |
| `text-display` | `36px / 44px, 500, -0.02em` | Landing hero, empty-state headline | Stitch `headline-xl` |
| `text-h1` | `28px / 36px, 500, -0.02em` | Page title | Stitch `headline-lg` |
| `text-h1-mobile` | `24px / 32px, 500, -0.02em` | Page title under 768px | Stitch `headline-lg-mobile` |
| `text-h2` | `20px / 28px, 500, -0.01em` | Section heading, card title | Stitch `headline-md` |
| `text-h3` | `16px / 24px, 500, -0.01em` | Subsection, dialog title | Stitch `headline-sm` |
| `text-body-lg` | `16px / 26px, 400` | Long-form reading (markdown answers) | Stitch `body-lg` |
| `text-body` | `14px / 22.4px, 400` | Default UI text | Stitch `body-md` |
| `text-body-sm` | `13px / 20px, 400` | Secondary UI text, table cells | Stitch `body-sm` |
| `text-eyebrow` | `12px / 16px, 500, +0.04em` | Uppercase labels, table headers | Stitch `label-eyebrow` |
| `text-code` | `13px / 18px, 400` | Executed code, preformatted output | Stitch `code-data` |
| `text-numeral` | `13px / 18px, 500` | Table numerals, metrics | Stitch `table-numeral` |

Accent-colored text never goes below 14px semibold: `#2E7DFF` on `#0A0B0D` is ~5.2:1, which passes AA for normal
text only. Smaller labels use `ink`.

## Spacing

The Dark Cockpit grid is 4px. `space` is the scale new work uses; `spacing` is the legacy px scale still consumed by
pre-repaint surfaces and is retired as each surface migrates.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `space-xs` | `4px` | Icon-to-label gaps | Stitch `space-xs` |
| `space-sm` | `8px` | Control padding, tight stacks | Stitch `space-sm` |
| `space-md` | `12px` | Card inner padding, form rows | Stitch `space-md` |
| `space-lg` | `16px` | Card padding, section gaps | Stitch `space-lg` |
| `space-xl` | `20px` | Card padding (roomy) | Stitch `space-xl` |
| `gutter` | `16px` | Gap between adjacent cards | Stitch `gutter` |
| `gutter-lg` | `24px` | Gap between card groups | Stitch `gutter-lg` |
| `margin` | `16px` | Content canvas edge padding | Stitch `margin` |
| `margin-md` | `24px` | Content canvas edge padding (wide) | Stitch `margin-md` |
| `margin-lg` | `32px` | Content canvas edge padding (hero) | Stitch `margin-lg` |
| `content-max` | `760px` | Chat column max width, centered | Stitch DESIGN.md |
| `sidebar-width` | `240px` | Fixed left sidebar at ≥1024px | Stitch DESIGN.md |
| `rail-width` | `64px` | Icon rail between 768px and 1023px | Stitch DESIGN.md |
| `topbar-height` | `56px` | Transparent topbar | Stitch DESIGN.md |

## Radius

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `radius-sm` | `4px` | Chips, badges, tiny controls | Stitch `rounded.sm` |
| `radius-md` | `8px` | Controls: buttons, inputs, nav items | Stitch DESIGN.md |
| `radius-card` | `10px` | Cards and panels | Stitch DESIGN.md |
| `radius-lg` | `12px` | Modals, glass surfaces, message groups | Stitch DESIGN.md |
| `radius-xl` | `16px` | Large containers, artboards | Stitch `rounded.lg` |
| `radius-pill` | `9999px` | Pills, avatars, toggles | Stitch `rounded.full` |

## Elevation

Dark Cockpit separates layers with borders and surface values, not with drop shadows. Two shadow tokens exist only
for surfaces that genuinely float above the app and must detach from it.

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `shadow-sm` | `0 1px 2px rgba(0, 0, 0, 0.4)` | Popover, tooltip (**added by the repaint**) | added |
| `shadow-lg` | `0 12px 32px rgba(0, 0, 0, 0.55)` | Modal, command palette (**added by the repaint**) | added |

## Glass

Accent only, never on data. Allowed on modals, command palette, toasts and the streaming "thinking" indicator.
Recipe: `surface-raised` at 75% opacity, `backdrop-filter: blur(20px)`, 1px `border-glass`, radius 12px.
Forbidden on tables, charts, chat content and forms.

| Token | Value | Source |
| --- | --- | --- |
| `glass-fill` | `rgba(22, 24, 29, 0.75)` | Stitch DESIGN.md |
| `glass-blur` | `blur(20px)` | Stitch DESIGN.md |

## Motion

**Added by the repaint.** Stitch's DESIGN.md says nothing about motion; the maintainer asked for a product that
"tenga animaciones y que se sienta vivo". This layer is the contract for that, and every rule respects
`prefers-reduced-motion: reduce` by collapsing to the final state with no travel.

| Token | Value | Usage |
| --- | --- | --- |
| `duration-instant` | `0ms` | Reduced-motion collapse, non-animated swaps |
| `duration-fast` | `120ms` | Hover, focus, color and opacity changes |
| `duration-base` | `180ms` | Enter/leave of small elements, nav transitions |
| `duration-slow` | `280ms` | Panels, modals, drawers, route transitions |
| `duration-slower` | `420ms` | Chart and table reveal, onboarding steps |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Default for anything that moves |
| `ease-decelerate` | `cubic-bezier(0, 0, 0.2, 1)` | Entering the screen |
| `ease-accelerate` | `cubic-bezier(0.4, 0, 1, 1)` | Leaving the screen |
| `ease-overshoot` | `cubic-bezier(0.34, 1.2, 0.64, 1)` | Attention: a value just landed |
| `shift-sm` | `4px` | Smallest travel of an entering element |
| `shift-md` | `8px` | Default travel |
| `shift-lg` | `16px` | Hero or panel travel |

Rules of motion:

1. Motion explains a change of state. It never decorates an idle surface and never loops.
2. Enter is faster than leave on the way out and slower on the way in: content decelerates into place.
3. One thing moves at a time per region. Streaming indicators pulse; they do not slide.
4. Never animate `width`, `height`, `top` or `left`: animate `transform` and `opacity` only.
5. Data never animates for spectacle: a chart reveals once, a table staggers once, and then it is still.

## Components

- **Buttons**: primary is accent fill with white text, radius 8px; secondary is `surface-raised` plus
  `border-subtle`; ghost is `ink-dim` and becomes `ink` on hover.
- **Inputs**: `surface` fill, 1px `border-subtle`; focus is an accent border plus a 2px `accent-focus-ring`.
- **Tables**: sticky header in `ink-dim` uppercase 12px, mono numerals right-aligned, no zebra stripes (1px row
  borders only), row hover is `surface-raised`.
- **Charts**: transparent plot background, `gridline` grid, mono axis labels. One accent plus the series ramp; the
  series ramp is never used for chrome.
- **Cards**: `surface`, radius 10px, 1px `border-subtle`, padding 16–20px.
- **Left sidebar**: 240px, `surface`, full height, fixed. Wordmark on top; nav (Chat, Archivos, Historial, Ajustes)
  with exactly one active item (accent text on `accent-subtle` background); user block at the bottom. Icons 20px
  stroke, always with labels.
- **Topbar**: 56px, transparent over `bg-base`. Left is the screen title or conversation name; right is at most one
  primary action.
- **Content canvas**: chat column max-width 760px centered; data screens (tables) use the full width.
- **Auth screens**: share the tokens but have no shell — one centered card on `bg-base`.
- **Responsive (desktop-first)**: ≥1024px full 240px sidebar; 768–1023px 64px icon rail with tooltips;
  <768px off-canvas drawer. Tables scroll horizontally inside their card.

## Voice

Spanish, neutral professional, tuteo. Short and precise, no exclamation marks. Empty states teach one next action.
Guarded by `web/src/__tests__/neutralCopy.test.ts`.
