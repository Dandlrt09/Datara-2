import { useCallback, useSyncExternalStore } from "react";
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
 * What the bounded restart request observed.
 *
 * `restarted`: the shell answered true and started the replacement process.
 * `refused`: the shell answered false (or the call threw), so nothing was
 *   started and asking again is safe.
 * `unconfirmed`: the shell did not answer within the bound. The request did
 *   leave the page, so the shell may still be completing it; a retry could
 *   start a second process on the same database.
 */
export type RestartRequestResult = "restarted" | "refused" | "unconfirmed";

/**
 * Ask the shell to restart Datara, but never wait forever (S6 / H3).
 *
 * Wraps `restartDesktopApp` in a bounded race. A shell that answers `false`
 * refused, so the caller may offer the control again. A shell that never
 * answers is a different truth: the request was sent but the app cannot
 * confirm it, and re-offering the control would let a retry spawn a second
 * replacement process on the same database. A late `true` from a shell that
 * finally answered is ignored too, for the same reason the page already told
 * the analyst the outcome was unconfirmed.
 */
export async function restartDesktopAppBounded(
  timeoutMs: number = RESTART_ANSWER_TIMEOUT_MS,
): Promise<RestartRequestResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<RestartRequestResult>((resolve) => {
    timer = setTimeout(() => resolve("unconfirmed"), timeoutMs);
  });
  try {
    const answered = restartDesktopApp().then(
      (ok): RestartRequestResult => (ok ? "restarted" : "refused"),
    );
    return await Promise.race([answered, bound]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The in-app state of the restart control for this boot. */
export type RestartUiState =
  | "idle"
  | "restarting"
  | "refused"
  | "unconfirmed";

/** Whether the restart control may send another request.
 *
 * Only `idle` (never asked) and `refused` (the shell itself answered false) may.
 * `restarting` is in flight, and `unconfirmed` is exactly the state where a
 * retry could spawn a second process, so the control stays off for the rest of
 * the boot there.
 */
export function canRequestRestart(state: RestartUiState): boolean {
  return state === "idle" || state === "refused";
}

/**
 * The restart control's state for this boot.
 *
 * It lives in module state, not React state, for the same reason `pending`
 * does: the folder screen hands the boot over to the restart notice, and a
 * request that already left the page without an answer must not be re-armed by
 * that screen change -- a retry there could spawn a second process on the same
 * database. A process restart resets it, which is exactly when the request no
 * longer applies. It is settable so tests can reset it between cases, the
 * same way `setRestartPending` is used.
 */
let restartState: RestartUiState = "idle";
const restartStateListeners = new Set<() => void>();

/** Read the current value. Stable reference, safe for `useSyncExternalStore`. */
function getRestartState(): RestartUiState {
  return restartState;
}

/** Set the value and notify every subscriber. No-op when it does not change. */
export function setRestartState(value: RestartUiState): void {
  if (restartState === value) return;
  restartState = value;
  for (const listener of restartStateListeners) listener();
}

function subscribeRestartState(listener: () => void): () => void {
  restartStateListeners.add(listener);
  return () => {
    restartStateListeners.delete(listener);
  };
}

/**
 * The restart control's state machine, shared by the restart notice and the
 * data-folder screen so the two can never offer different retry rules.
 */
export function useBoundedRestart(): {
  state: RestartUiState;
  requestRestart: () => void;
} {
  const state = useSyncExternalStore(
    subscribeRestartState,
    getRestartState,
    getRestartState,
  );

  const requestRestart = useCallback(() => {
    if (!canRequestRestart(getRestartState())) return;
    setRestartState("restarting");
    void restartDesktopAppBounded().then((result) => {
      if (result === "refused") setRestartState("refused");
      else if (result === "unconfirmed") setRestartState("unconfirmed");
      else setRestartState("idle");
    });
  }, []);

  return { state, requestRestart };
}

/** React binding for the flag. */
export function useRestartPending(): boolean {
  return useSyncExternalStore(
    subscribeRestartPending,
    isRestartPending,
    isRestartPending,
  );
}
