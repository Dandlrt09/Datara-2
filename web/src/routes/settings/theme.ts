// Styles for the Ajustes surface, built from the design tokens.
//
// The screen used to carry its own palette: blue borders, pale blue fills on
// selected state, grey hints and bare white fields. Those values predate the
// Dark Cockpit repaint, so the screen rendered as a light-theme island inside a
// dark shell.
// Every value here comes from `design/tokens.ts`, which is the single source of
// visual truth (`darkCockpitSurfaces.test.ts` pins that for this file pair).
//
// Inline style objects instead of CSS classes on purpose: the two surfaces that
// share these pieces (`SettingsView` and the guided flow) live under different
// containers, and the repo's `.d-*` classes describe the shell and the data
// screens, not this form. The tokens keep the values honest; the shape stays
// local.

import type { CSSProperties } from "react";
import { font, glass, palette, radius, space, text } from "../../design/tokens";

/** A card: one step of the configuration. */
export const CARD: CSSProperties = {
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
  padding: `${space.lg}px ${space.xl}px`,
};

/** A recessed block inside a card: a guide, a note about the server. */
export const WELL: CSSProperties = {
  background: palette.surfaceSunken,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  padding: `${space.md}px ${space.lg}px`,
};

export const PAGE_TITLE: CSSProperties = {
  ...text.h1,
  margin: `${space.sm}px 0 6px`,
};

export const PAGE_LEDE: CSSProperties = {
  color: palette.inkDim,
  margin: `0 0 ${space.gutterLg}px`,
  maxWidth: "62ch",
};

export const SECTION_TITLE: CSSProperties = {
  ...text.h2,
  margin: `0 0 ${space.md}px`,
};

export const STEP_TITLE: CSSProperties = {
  ...text.h3,
  margin: 0,
};

/** The one-line summary a closed step shows: the value it currently holds. */
export const STEP_SUMMARY: CSSProperties = {
  ...text.bodySm,
  color: palette.inkDim,
  margin: "2px 0 0",
};

export const FIELD: CSSProperties = { marginBottom: space.lg };

export const FIELD_LABEL: CSSProperties = {
  ...text.bodySm,
  display: "block",
  fontWeight: 500,
  marginBottom: 6,
};

export const INPUT: CSSProperties = {
  ...text.body,
  width: "100%",
  padding: `${space.sm + 1}px ${space.md}px`,
  background: palette.surfaceRaised,
  color: palette.ink,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  fontFamily: font.sans,
};

export const INPUT_READONLY: CSSProperties = {
  ...INPUT,
  background: palette.surfaceSunken,
  color: palette.inkDim,
};

export const HINT: CSSProperties = {
  ...text.bodySm,
  color: palette.inkDim,
  margin: "4px 0",
};

export const MONO: CSSProperties = {
  ...text.code,
  fontFamily: font.mono,
};

/** A secondary action drawn as a link: 13px, underlined, never a 0.85em speck. */
export const LINK_BUTTON: CSSProperties = {
  ...text.bodySm,
  background: "none",
  border: "none",
  color: palette.accentSoft,
  cursor: "pointer",
  padding: 0,
  textDecoration: "underline",
  textUnderlineOffset: 2,
};

export const LINK_ROW: CSSProperties = {
  display: "flex",
  gap: 14,
  alignItems: "baseline",
  marginTop: space.xs,
};

export const BUTTON_BASE: CSSProperties = {
  ...text.body,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: space.sm,
  padding: `${space.sm + 1}px ${space.lg}px`,
  borderRadius: radius.md,
  border: "1px solid transparent",
  cursor: "pointer",
  fontFamily: font.sans,
};

export const BUTTON_PRIMARY: CSSProperties = {
  ...BUTTON_BASE,
  background: palette.accent,
  color: palette.onAccent,
  fontWeight: 500,
};

export const BUTTON_SECONDARY: CSSProperties = {
  ...BUTTON_BASE,
  background: palette.surfaceRaised,
  color: palette.ink,
  border: `1px solid ${palette.borderSubtle}`,
};

export const BUTTON_DISABLED: CSSProperties = {
  background: palette.surfaceRaised,
  color: palette.inkDim,
  borderColor: palette.borderSubtle,
  cursor: "not-allowed",
};

/** The sticky save bar: glass, because it floats over scrolled content. */
export const SAVE_BAR: CSSProperties = {
  position: "sticky",
  bottom: 0,
  zIndex: 5,
  display: "flex",
  alignItems: "center",
  gap: space.md,
  marginTop: space.lg,
  padding: `${space.md}px ${space.lg}px`,
  background: palette.surfaceRaised,
  backdropFilter: glass.blur,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
};

export const BADGE: CSSProperties = {
  ...text.eyebrow,
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 6px",
  borderRadius: radius.sm,
  color: palette.inkDim,
  border: `1px solid ${palette.borderHover}`,
  background: palette.surfaceRaised,
};

export const BADGE_SUCCESS: CSSProperties = {
  ...BADGE,
  color: palette.success,
};

export const BADGE_ACCENT: CSSProperties = {
  ...BADGE,
  color: palette.accentSoft,
  borderColor: palette.accent,
  background: palette.accentSubtle,
};

export const STATUS_LINE: CSSProperties = { ...text.bodySm, margin: "8px 0" };

export const STATUS_SUCCESS: CSSProperties = {
  ...STATUS_LINE,
  color: palette.success,
};

export const STATUS_ERROR: CSSProperties = {
  ...STATUS_LINE,
  color: palette.errorText,
};

export const STATUS_WARNING: CSSProperties = {
  ...STATUS_LINE,
  color: palette.warning,
};

/** The number that marks a step, and its three states. */
export const STEP_NUMBER: CSSProperties = {
  width: 28,
  height: 28,
  flex: "none",
  display: "grid",
  placeItems: "center",
  borderRadius: radius.pill,
  fontFamily: font.mono,
  fontSize: 13,
  fontWeight: 500,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderHover}`,
  color: palette.inkDim,
};

export const STEP_NUMBER_DONE: CSSProperties = {
  ...STEP_NUMBER,
  color: palette.success,
};

export const STEP_NUMBER_CURRENT: CSSProperties = {
  ...STEP_NUMBER,
  background: palette.accent,
  borderColor: palette.accent,
  color: palette.onAccent,
};

export const STEP_HEAD: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: space.md,
};

export const STEP_BODY: CSSProperties = {
  marginTop: space.lg,
  paddingTop: space.lg,
  borderTop: `1px solid ${palette.gridline}`,
};

/** A clickable model card: the catalog entry an analyst can pick. */
export function modelCardStyle(selected: boolean): CSSProperties {
  return {
    display: "block",
    width: "100%",
    textAlign: "left",
    marginBottom: 6,
    padding: space.md,
    borderRadius: radius.md,
    border: selected ? `1px solid ${palette.accent}` : `1px solid ${palette.borderSubtle}`,
    background: selected ? palette.accentSubtle : palette.surfaceRaised,
    color: palette.ink,
    cursor: "pointer",
    font: "inherit",
  };
}

/** Focus and hover are the two states the old inline styles never showed. */
export const FOCUSABLE_NOTE = {
  /** Apply on `:focus-visible` through the caller's own selector. */
  outline: `2px solid ${palette.accentFocusRing}`,
  outlineOffset: 2,
} as const;

/** A wizard step chip in the progress bar. */
export function segmentStyle(on: boolean): CSSProperties {
  return {
    height: 3,
    flex: 1,
    borderRadius: radius.pill,
    background: on ? palette.accent : palette.gridline,
  };
}

export const STEP_COUNTER: CSSProperties = {
  ...text.eyebrow,
  color: palette.inkDim,
  margin: "20px 0 8px",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

export const QUESTION: CSSProperties = {
  ...text.h1,
  margin: "0 0 8px",
};

/** A provider or model option drawn as a card with a native radio inside. */
export function choiceCardStyle(selected: boolean): CSSProperties {
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: space.md,
    padding: `${space.md}px ${space.md + 2}px`,
    marginBottom: 8,
    borderRadius: radius.md,
    border: selected ? `1px solid ${palette.accent}` : `1px solid ${palette.borderSubtle}`,
    background: selected ? palette.accentSubtle : palette.surfaceRaised,
    color: palette.ink,
    cursor: "pointer",
  };
}

export const CHOICE_NAME: CSSProperties = {
  ...text.body,
  display: "flex",
  alignItems: "center",
  gap: space.sm,
  fontWeight: 500,
};

export const CHOICE_NOTE: CSSProperties = {
  ...text.bodySm,
  display: "block",
  color: palette.inkDim,
};
