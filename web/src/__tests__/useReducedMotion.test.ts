import { describe, it, expect, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useReducedMotion } from "../lib/useReducedMotion";

/**
 * The hook exists because jsdom and SSR cannot answer a media query, and
 * because a preference read at the wrong moment is how a
 * vestibular-triggering animation leaks through to a user who asked for none.
 */

type Listener = (event: MediaQueryListEvent) => void;

/** Minimal `matchMedia` stand-in, since jsdom does not implement it. */
function stubMatchMedia(matches: boolean, options: { legacy?: boolean } = {}) {
  const listeners = new Set<Listener>();
  const legacyListeners = new Set<Listener>();
  const query = {
    matches,
    media: "(prefers-reduced-motion: reduce)",
    addEventListener: options.legacy ? undefined : (_: string, listener: Listener) => void listeners.add(listener),
    removeEventListener: options.legacy
      ? undefined
      : (_: string, listener: Listener) => void listeners.delete(listener),
    addListener: (listener: Listener) => void legacyListeners.add(listener),
    removeListener: (listener: Listener) => void legacyListeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", vi.fn(() => query));
  return {
    fire(next: boolean) {
      query.matches = next;
      const event = { matches: next } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
      legacyListeners.forEach((listener) => listener(event));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useReducedMotion", () => {
  it("returns false when the environment cannot answer a media query", () => {
    // jsdom default: no `window.matchMedia` at all.
    expect(typeof window.matchMedia).toBe("undefined");
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
  });

  it("reads the preference on mount and follows it when it changes", () => {
    const media = stubMatchMedia(true);
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);

    act(() => media.fire(false));
    expect(result.current).toBe(false);

    act(() => media.fire(true));
    expect(result.current).toBe(true);
  });

  it("keeps working through the deprecated listener pair used by older Safari", () => {
    const media = stubMatchMedia(false, { legacy: true });
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);

    act(() => media.fire(true));
    expect(result.current).toBe(true);
  });

  it("stops listening after unmount", () => {
    const media = stubMatchMedia(false);
    const { result, unmount } = renderHook(() => useReducedMotion());
    unmount();

    // A listener left behind would warn about a state update on an unmounted
    // component; React raises that as a console error.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    act(() => media.fire(true));
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
    expect(result.current).toBe(false);
  });
});
