import type { CSSProperties } from "react";
import { elevation, palette, radius, space } from "../design/tokens";

/**
 * One definition of the modal chrome shared by the privacy panel and the
 * save-analysis dialog. Both used to carry a private copy of the scrim
 * literal, the overlay layer and the panel surface; the values were identical
 * and no test pinned them, so a restyle of one dialog would have drifted
 * silently from the other.
 *
 * Only the chrome both dialogs genuinely agree on lives here. Geometry that
 * differs is deliberate and stays at the call site: the privacy panel adds
 * `maxWidth: 560`, `maxHeight: "85vh"` and `overflowY: "auto"`, and
 * save-analysis adds `maxWidth: 420`.
 *
 * The values stay inline styles (not `.d-*` classes) on purpose: the focused
 * suites assert them through the element's `style` attribute, which is exactly
 * the no-drift proof this module exists to keep.
 */

/** Flat scrim behind the dialogs. Dark Cockpit forbids glass on forms. */
export const SCRIM_FILL = "rgba(0, 0, 0, 0.5)";

/**
 * The scrim layer: fixed, full viewport, centred, above the app. Identical for
 * both dialogs.
 */
export const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: SCRIM_FILL,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: space.gutterLg,
  zIndex: 1000,
};

/**
 * The panel surface both dialogs agree on: solid `surface`, 1px
 * `border-subtle`, radius 12 and `shadow-lg` at 90% width. Each dialog adds
 * its own `maxWidth` (and, for the privacy panel, `maxHeight`/`overflowY`) at
 * the call site.
 */
export const panelChromeStyle: CSSProperties = {
  position: "relative",
  width: "90%",
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.lg,
  boxShadow: elevation.lg,
  padding: space.gutterLg,
};
