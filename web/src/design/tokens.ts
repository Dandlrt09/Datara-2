/**
 * Design tokens for the Datara UI — Dark Cockpit.
 *
 * Single source of truth for the visual values consumed by every surface.
 * Every literal here is copied from the Dark Cockpit design system (Stitch
 * project "Datara 2"), which the repo mirrors as `design/system.md`; the
 * prose rules of that system live there, the values live here.
 *
 * The file has two layers, on purpose:
 *
 *   1. **Primer** — new work reads `palette`, `space`, `layout`, `text`,
 *      `radius`, `elevation` and `glass`. These names describe Dark Cockpit.
 *   2. **Legacy aliases** — `colors`, `spacing`, `typography` and `radii` are
 *      the light-theme names still imported by pre-repaint surfaces. Their
 *      colour values were remapped to Dark Cockpit (the repaint flips the app
 *      to dark), but their geometry is deliberately untouched: shrinking or
 *      growing paddings behind a surface nobody migrated yet is how layouts
 *      break unnoticed. Each surface migrates to the primer as the repaint
 *      reaches it (tasks T2-T5), and the alias block shrinks with it.
 */

/* ==================================================================== *
 * Primer — Dark Cockpit                                                *
 * ==================================================================== */

/**
 * The whole colour vocabulary. One accent only (electric blue); hierarchy
 * comes from surface values and opacity tiers of white, never from a new
 * colour. Status colours are for small areas and never decorate chrome.
 */
export const palette = {
  /** App background. Near black on purpose: never pure `#000`. */
  bgBase: "#0A0B0D",
  /** Recessed wells: code blocks, plain-text previews. */
  surfaceSunken: "#0d0e10",
  /** Cards, sidebar, inputs, assistant message. */
  surface: "#101216",
  /** Hover states, elevated cards, modal base. */
  surfaceRaised: "#16181D",
  /** Primary text. */
  ink: "#E6E8EC",
  /** Secondary text. */
  inkDim: "#9AA0AA",
  /** Tertiary text and disabled state. */
  inkFaint: "#6B7280",
  /** The single accent: CTAs, active nav, links, focus ring, brand. */
  accent: "#2E7DFF",
  /** Text and icons rendered on the accent fill. */
  onAccent: "#FFFFFF",
  /** Accent used as text on dark, for small sizes. */
  accentSoft: "#afc6ff",
  /** Selection and active-nav background tint. */
  accentSubtle: "rgba(46, 125, 255, 0.08)",
  /** 2px ring drawn around a focused control. */
  accentFocusRing: "rgba(46, 125, 255, 0.25)",
  /** Default 1px border of every card, input and table row. */
  borderSubtle: "rgba(255, 255, 255, 0.08)",
  /** Border on hover. */
  borderHover: "rgba(255, 255, 255, 0.12)",
  /** 1px border of glass surfaces. */
  borderGlass: "rgba(255, 255, 255, 0.10)",
  /** Chart gridlines and table separators. */
  gridline: "rgba(255, 255, 255, 0.06)",

  // Status — muted, small areas only.
  /** Confirmation and saved state. */
  success: "#3FB68B",
  /** Non-blocking notice. */
  warning: "#D9A03F",
  /** Failure border and retryable failure surface. */
  error: "#E5625E",
  /** Error heading on dark. */
  errorText: "#ffb4ab",
  /** Error card background tint. */
  errorSurface: "rgba(229, 98, 94, 0.10)",
  /** Warning heading on dark. */
  warningText: "#D9A03F",
  /** Warning card background tint. */
  warningSurface: "rgba(217, 160, 63, 0.10)",
  /** Informational border: the accent, because there is no second blue. */
  info: "#2E7DFF",
  /** Informational heading on dark. */
  infoText: "#afc6ff",
  /** Informational card background tint. */
  infoSurface: "rgba(46, 125, 255, 0.08)",
} as const;

/** The 4px spacing grid. New work uses these; legacy `spacing` retires. */
export const space = {
  /** Icon-to-label gaps. */
  xs: 4,
  /** Control padding and tight stacks. */
  sm: 8,
  /** Card inner padding, form rows. */
  md: 12,
  /** Card padding, section gaps. */
  lg: 16,
  /** Roomy card padding. */
  xl: 20,
  /** Gap between adjacent cards. */
  gutter: 16,
  /** Gap between card groups. */
  gutterLg: 24,
  /** Content canvas edge padding. */
  margin: 16,
  /** Content canvas edge padding, wide viewports. */
  marginMd: 24,
  /** Content canvas edge padding, hero blocks. */
  marginLg: 32,
} as const;

/** Structural measurements of the app shell (px). */
export const layout = {
  /** Fixed left sidebar at >=1024px. */
  sidebarWidth: 240,
  /** Icon rail between 768px and 1023px. */
  railWidth: 64,
  /** Transparent topbar height. */
  topbarHeight: 56,
  /** Chat column max width, centered. */
  contentMaxWidth: 760,
  /** Breakpoints, mobile last. */
  breakpoint: {
    /** Below this the sidebar becomes an off-canvas drawer. */
    mobile: 768,
    /** From this width the sidebar shows full labels. */
    desktop: 1024,
  },
} as const;

/**
 * Type scale in CSS-ready strings (`size/lineHeight` split into two fields).
 * Inter for UI, JetBrains Mono for anything numeric or machine-made. Neither
 * font is bundled or fetched: the stacks below resolve to the platform's
 * system font when the family is not installed, so the app never waits on a
 * network request. Bundling the woff2 files is a separate, costed decision.
 *
 * `lineHeight` carries its unit on purpose, and every entry is spread straight
 * into inline styles. A bare `lineHeight: 22.4` in CSS is not 22.4 pixels: it
 * is 22.4 TIMES the font size, so over 14px text that is 313px per line.
 * React forwards the number untouched (it only appends `px` to `fontSize`),
 * which is how a unitless value tore `PrivacyPanel` and `SaveAnalysisDialog`
 * apart, one line of text per screen, in 0.2.0. Do not "simplify" these back
 * to numbers: `tokens.test.ts` pins the unit.
 */
export const text = {
  display: { fontSize: 36, lineHeight: "44px", fontWeight: 500, letterSpacing: "-0.02em" },
  h1: { fontSize: 28, lineHeight: "36px", fontWeight: 500, letterSpacing: "-0.02em" },
  h1Mobile: { fontSize: 24, lineHeight: "32px", fontWeight: 500, letterSpacing: "-0.02em" },
  h2: { fontSize: 20, lineHeight: "28px", fontWeight: 500, letterSpacing: "-0.01em" },
  h3: { fontSize: 16, lineHeight: "24px", fontWeight: 500, letterSpacing: "-0.01em" },
  bodyLg: { fontSize: 16, lineHeight: "26px", fontWeight: 400, letterSpacing: "0" },
  body: { fontSize: 14, lineHeight: "22.4px", fontWeight: 400, letterSpacing: "0" },
  bodySm: { fontSize: 13, lineHeight: "20px", fontWeight: 400, letterSpacing: "0" },
  eyebrow: { fontSize: 12, lineHeight: "16px", fontWeight: 500, letterSpacing: "0.04em" },
  code: { fontSize: 13, lineHeight: "18px", fontWeight: 400, letterSpacing: "0" },
  numeral: { fontSize: 13, lineHeight: "18px", fontWeight: 500, letterSpacing: "0" },
} as const;

/** Font families. Accent text never goes below 14px semibold. */
export const font = {
  /** All UI text. */
  sans: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  /** Code, numerals, file names, model ids. */
  mono: '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace',
} as const;

/** Border radii in px. Controls 8, cards 10, modals 12. */
export const radius = {
  /** Chips, badges, tiny controls. */
  sm: 4,
  /** Controls: buttons, inputs, nav items. */
  md: 8,
  /** Cards and panels. */
  card: 10,
  /** Modals, glass surfaces, message groups. */
  lg: 12,
  /** Large containers. */
  xl: 16,
  /** Pills, avatars, toggles. */
  pill: 9999,
} as const;

/**
 * Elevation. Dark Cockpit separates layers with borders and surface values,
 * not with drop shadows; these two exist only for surfaces that must detach
 * from the app: popovers and modals.
 */
export const elevation = {
  /** Popover, tooltip. */
  sm: "0 1px 2px rgba(0, 0, 0, 0.4)",
  /** Modal, command palette. */
  lg: "0 12px 32px rgba(0, 0, 0, 0.55)",
} as const;

/**
 * Glass: accent surfaces only, never on data. Allowed on modals, command
 * palette, toasts and the streaming indicator. Forbidden on tables, charts,
 * chat content and forms.
 */
export const glass = {
  /** Fill for a glass surface. */
  fill: "rgba(22, 24, 29, 0.75)",
  /** Backdrop blur applied with the fill. */
  blur: "blur(20px)",
} as const;

/* ==================================================================== *
 * Legacy aliases — pre-repaint names, colour-remapped only             *
 * ==================================================================== */

/**
 * Colour names still imported by pre-repaint surfaces. Values were remapped
 * to Dark Cockpit so the whole app flips to dark in one step; the names are
 * inaccurate for the new design (a `surfaceBubble` is just a surface) and
 * disappear as each surface migrates to `palette`.
 *
 * `null` would be a bug: every key here must keep its old name, because the
 * surfaces not yet migrated read these keys verbatim.
 */
export const colors = {
  /** Accent fill (user message bubble). */
  accent: palette.accent,
  /** Text on the accent fill. */
  onAccent: palette.onAccent,
  /** Assistant message surface. */
  surfaceBubble: palette.surface,
  /** Soft surface behind plain-text artifact previews. */
  surfaceSubtle: palette.surfaceSunken,
  /** Body text on dark surfaces. */
  textPrimary: palette.ink,
  /** De-emphasized text (token/cost meta line). */
  textMuted: palette.inkDim,
  /** Hairline border of artifact previews. */
  borderLight: palette.borderSubtle,

  // Code block ---------------------------------------------------------
  /** Executed-code <pre> background. */
  codeSurface: palette.surfaceSunken,
  /** Code block header strip background. */
  codeHeaderSurface: palette.surfaceRaised,
  /** Code block container border. */
  codeBorder: palette.borderSubtle,
  /** Executed-code text colour. */
  codeText: palette.ink,
  /** Language label in the code block header. */
  codeHeaderText: palette.inkDim,
  /** Copy button background (idle). */
  codeButtonSurface: palette.surfaceRaised,
  /** Copy button background (clipboard error state). */
  codeButtonSurfaceError: "rgba(229, 98, 94, 0.15)",
  /** Copy button label colour. */
  codeButtonText: palette.ink,

  // Error / status families --------------------------------------------
  /** Error card border, retryable failure surfaces. */
  danger: palette.error,
  /** Error card heading. */
  dangerText: palette.errorText,
  /** Error card background tint. */
  dangerSurface: palette.errorSurface,
  /** Warning card border (non-retryable notice). */
  warning: palette.warning,
  /** Warning card heading. */
  warningText: palette.warningText,
  /** Warning card background tint. */
  warningSurface: palette.warningSurface,
  /** Info card border (neutral notification). */
  info: palette.info,
  /** Info card heading. */
  infoText: palette.infoText,
  /** Info card background tint. */
  infoSurface: palette.infoSurface,
} as const;

/**
 * Legacy px spacing scale, still consumed by pre-repaint surfaces.
 *
 * `lg` (10px) sits off the 4px grid: it is preserved from the current code
 * header / artifact paddings until the surface that uses it migrates to
 * `space`. Do not "fix" it here — the fix is the migration, which is the only
 * place where the resulting layout change can be seen and reviewed.
 */
export const spacing = {
  /** No spacing (resets). */
  none: 0,
  xs: 2,
  sm: 4,
  md: 8,
  /** Off-grid step (see block comment). */
  lg: 10,
  xl: 12,
  xxl: 16,
} as const;

/** Legacy typography primitives used by the chat message surfaces. */
export const typography = {
  /** Monospace stack for executed-code surfaces. */
  fontMono: font.mono,
  /** Relative font sizes (em) for secondary text inside messages. */
  fontSize: {
    /** Meta line, code header label, copy button. */
    xs: "0.75em",
    /** Code text, plain-text artifact preview. */
    sm: "0.85em",
  },
} as const;

/**
 * Legacy radii in px, ascending. The scale predates Dark Cockpit (6px and 8px
 * are not system values); it is preserved byte-identical until the surfaces
 * that consume it migrate to `radius`, so that a radius change is reviewed
 * next to the surface it belongs to.
 */
export const radii = {
  /** Small controls (copy button). */
  sm: 4,
  /** Inline preview panels (plain-text artifact preview). */
  md: 6,
  /** Contained blocks (code block container). */
  lg: 8,
  /** Message bubbles. */
  xl: 12,
} as const;
