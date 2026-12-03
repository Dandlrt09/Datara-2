/**
 * Motion tokens for the Datara UI — Dark Cockpit.
 *
 * The design system in Stitch says nothing about motion; this layer is added
 * by the repaint because the product has to explain its own state changes
 * (streaming answers, arriving artifacts, panels opening). Its rules are
 * documented in `design/system.md` and its values are mirrored in the CSS
 * custom properties of `web/src/styles/global.css`.
 *
 * The rules, in one place:
 *
 *   1. Motion explains a change of state. It never decorates an idle surface
 *      and never loops.
 *   2. Content decelerates into place.
 *   3. One thing moves at a time per region.
 *   4. Never animate `width`, `height`, `top` or `left`: only `transform` and
 *      `opacity`.
 *   5. Data never animates for spectacle: a chart reveals once, a table
 *      staggers once, then it is still.
 *   6. Anything driven by these tokens collapses under
 *      `prefers-reduced-motion: reduce` (see `useReducedMotion`).
 */

/** Durations in milliseconds. */
export const duration = {
  /** Reduced-motion collapse and non-animated swaps. */
  instant: 0,
  /** Hover, focus, colour and opacity changes. */
  fast: 120,
  /** Enter/leave of small elements, nav transitions. */
  base: 180,
  /** Panels, modals, drawers, route transitions. */
  slow: 280,
  /** Chart and table reveal, onboarding steps. */
  slower: 420,
} as const;

/** Easing curves, as CSS `cubic-bezier()` strings. */
export const easing = {
  /** Default for anything that moves. */
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  /** Entering the screen. */
  decelerate: "cubic-bezier(0, 0, 0.2, 1)",
  /** Leaving the screen. */
  accelerate: "cubic-bezier(0.4, 0, 1, 1)",
  /** Attention: a value just landed. */
  overshoot: "cubic-bezier(0.34, 1.2, 0.64, 1)",
} as const;

/** Travel distance in px for an entering or leaving element. */
export const shift = {
  /** Smallest travel. */
  sm: 4,
  /** Default travel. */
  md: 8,
  /** Hero or panel travel. */
  lg: 16,
} as const;

/** Options accepted by {@link transition}. */
export interface TransitionOptions {
  /** Duration token value in ms. Defaults to `duration.base`. */
  durationMs?: number;
  /** Easing token value. Defaults to `easing.standard`. */
  easingValue?: string;
  /** Delay in ms, for staggered reveals. Defaults to 0. */
  delayMs?: number;
}

/**
 * Builds a CSS `transition` value for the inline-styled surfaces of this app.
 *
 * ```ts
 * transition("background-color")                       // background-color 180ms <standard>
 * transition(["border-color", "color"], { durationMs: duration.fast })
 * ```
 *
 * Pass the tokens; do not hand-write a duration next to a call site.
 */
export function transition(
  property: string | readonly string[],
  options: TransitionOptions = {},
): string {
  const properties = typeof property === "string" ? [property] : property;
  const { durationMs = duration.base, easingValue = easing.standard, delayMs = 0 } = options;
  const to = delayMs > 0 ? ` ${delayMs}ms` : "";
  return properties.map((name) => `${name} ${durationMs}ms ${easingValue}${to}`).join(", ");
}
