/**
 * Whether the desktop shell exposes a verb this boot (S1/S7).
 *
 * The packaged app renders the same SPA in a pywebview window; the browser and
 * the test environment have no shell. The real calls live in `desktopBridge.ts`
 * behind optional chaining, but a control that cannot work in a browser should
 * not be offered at all: this only answers whether the verb exists, and the
 * bridge still owns every call.
 *
 * The shell can inject `window.pywebview.api` after the first paint, so the
 * hook re-checks on `pywebviewready`: a one-shot read would hide the picker for
 * good.
 */
import { useEffect, useState } from "react";

/** The shell verbs the frontend offers a desktop-only control for. */
export type DesktopVerb = "pick_folder" | "restart";

interface ShellApi {
  pick_folder?: unknown;
  restart?: unknown;
}

interface ShellWindow extends Window {
  pywebview?: { api?: ShellApi };
}

/** Whether a bridge verb exists right now. */
export function hasDesktopVerb(verb: DesktopVerb): boolean {
  const api = (window as ShellWindow).pywebview?.api;
  return typeof api?.[verb] === "function";
}

/** Track a shell verb, re-checking on `pywebviewready`. */
export function useDesktopVerb(verb: DesktopVerb): boolean {
  const [available, setAvailable] = useState(() => hasDesktopVerb(verb));
  useEffect(() => {
    if (available) return;
    const check = () => setAvailable(hasDesktopVerb(verb));
    window.addEventListener("pywebviewready", check);
    check();
    return () => window.removeEventListener("pywebviewready", check);
  }, [available, verb]);
  return available;
}
