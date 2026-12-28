import { useSyncExternalStore } from "react";
import { restartDesktopApp } from "./desktopBridge";

/**
 * Whether this boot is waiting for a restart to apply a newly chosen data
 * folder (H2 / S5).
 *
 * The data-folder screen flips it once the choice lands; the new folder only
 * takes effect on the next boot, so in that state the safe way out is closing
 * and reopening Datara, not putting a password. The desktop close guard reads
 * it to propose the restart-consistent action instead of routing to the lock
 * section, which resolves nothing there.
 *
 * It lives in module state, not React state, because it must outlast the
 * folder screen: the app then swaps in the full-screen restart notice, and the
 * guard still has to know a restart is pending. The notice raises it while it
 * is on screen and clears it when it goes away, so it is no longer a one-way
 * latch; a process restart resets it too, which is exactly the moment the new
 * folder has been applied.
 *
 * The same module owns the bounded restart request, because a bridge call that
 * never settles is the other half of "this boot is waiting for a restart".
 */
let pending = false;
const listeners = new Set<() => void>();

/** Read the current value. Stable reference, safe for `useSyncExternalStore`. */
export function isRestartPending(): boolean {
  return pending;
}

/** Set the flag and notify every subscriber. No-op when it does not change. */
export function setRestartPending(value: boolean): void {
  if (pending === value) return;
  pending = value;
  for (const listener of listeners) listener();
}

/** Release the flag once the restart no longer applies (H2 / S5).
 *
 * The flag used to be a one-way latch: once the folder screen set it, nothing
 * in the same boot lowered it. It is the close guard's only signal that a
 * restart is pending, so it has to track the real condition. The restart notice
 * raises it while it is on screen and clears it when it goes away, which is the
 * moment the boot no longer owes a restart.
 */
export function clearRestartPending(): void {
  setRestartPending(false);
}

/** Subscribe to changes; returns the unsubscriber `useSyncExternalStore` wants. */
export function subscribeRestartPending(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How long the page waits for the shell to answer a restart request.
 *
 * The shell destroys the window on a real success, so a genuine restart never
 * reaches this bound; it exists for a bridge call that never settles (a wedged
 * shell), which used to leave the button latched on "Reiniciando…" forever.
 */
export const RESTART_ANSWER_TIMEOUT_MS = 4000;

/**
 * Ask the shell to restart Datara, but never wait forever (S6 / H3).
 *
 * Wraps `restartDesktopApp` in a bounded race: when the shell does not answer
 * within `timeoutMs`, this resolves `false` so the caller re-enables the control
 * and names the failure instead of implying a restart happened. A late `true`
 * from a shell that finally answered is ignored, which is the honest outcome
 * once the page has already told the analyst the attempt failed.
 */
export async function restartDesktopAppBounded(
  timeoutMs: number = RESTART_ANSWER_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([restartDesktopApp(), bound]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** React binding for the flag. */
export function useRestartPending(): boolean {
  return useSyncExternalStore(
    subscribeRestartPending,
    isRestartPending,
    isRestartPending,
  );
}
