import { useEffect, useState } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Reads the user's motion preference from the OS.
 *
 * The CSS layer already collapses every keyframe and transition through a
 * `prefers-reduced-motion` block in `web/src/styles/global.css`. This hook is
 * for the handful of animations JavaScript drives itself (staggering a list,
 * sequencing an enter/leave), where CSS cannot decide: those must skip their
 * travel and land directly on the final state.
 *
 * Returns `false` when the environment cannot answer the query (jsdom, SSR,
 * an old browser), which keeps the animated path as the default.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readPreference);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;

    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = () => setReduced(mediaQuery.matches);
    // Sync once on mount: the query may have changed between the initial
    // state read and this effect, and a preference read at the wrong time is
    // exactly how a vestibular-triggering animation leaks through.
    onChange();

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", onChange);
      return () => mediaQuery.removeEventListener("change", onChange);
    }
    // Safari < 14 only exposes the deprecated listener pair.
    mediaQuery.addListener(onChange);
    return () => mediaQuery.removeListener(onChange);
  }, []);

  return reduced;
}

function readPreference(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}
