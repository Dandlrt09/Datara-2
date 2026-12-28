import { useSyncExternalStore } from "react";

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
 * guard still has to know a restart is pending. A process restart resets it,
 * which is exactly the moment the new folder has been applied.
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

/** Subscribe to changes; returns the unsubscriber `useSyncExternalStore` wants. */
export function subscribeRestartPending(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React binding for the flag. */
export function useRestartPending(): boolean {
  return useSyncExternalStore(
    subscribeRestartPending,
    isRestartPending,
    isRestartPending,
  );
}
