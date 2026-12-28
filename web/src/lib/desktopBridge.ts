/**
 * The browser <-> desktop-shell bridge (S2/S3, S6/S7/S8).
 *
 * The packaged app renders the same SPA in a pywebview window. pywebview is a
 * desktop extra and is absent in the browser and in the test environment, so
 * every touch of it lives here behind optional chaining: the app must behave
 * exactly like a plain tab when there is no shell.
 *
 * The shell drives the warning through a global function it evaluates in the
 * page (`window.__dataraCloseGuardWarn`), and the frontend answers it through
 * `window.pywebview.api.confirm_close`. The global returns `true` once the
 * dialog is on screen; the shell reads that truthy value and lets the close
 * through when nothing could render, so a boot-time race can never trap the
 * analyst in a window they cannot close (see `server/desktop.py`).
 *
 * Beyond the close guard the same api object carries the native folder picker
 * (`pick_folder`), the "save as" dialog (`save_file`) and the app relaunch
 * (`restart`). Their wrappers below return a {@link DesktopDialogResult} so a
 * caller can tell a cancelled dialog from a missing or failing shell and
 * choose the browser fallback without ever seeing a thrown error.
 */

/** Event the guard dispatches; `DesktopCloseGuard` listens and opens the dialog. */
export const CLOSE_GUARD_EVENT = "datara:desktop-close-guard";

/** The `LocalLockSection` DOM id the notices jump to. */
export const LOCK_SECTION_ID = "local-lock";

/** Where "Poner una contraseña" sends the analyst: Perfil, on the lock section. */
export const LOCK_SECTION_PATH = `/app/profile#${LOCK_SECTION_ID}`;

interface PywebviewApi {
  /** `server/desktop.py`'s js_api method: confirms the close and destroys the window. */
  confirm_close?: () => void;
  /** Opens the OS folder picker; the absolute path, or null when cancelled. */
  pick_folder?: () => Promise<string | null> | string | null;
  /** Opens the OS save dialog seeded with the suggested name; path or null. */
  save_file?: (suggestedName?: string) => Promise<string | null> | string | null;
  /** Starts a replacement process and destroys the window; false when it could not. */
  restart?: () => Promise<boolean> | boolean;
}

/**
 * What a shell dialog answered.
 *
 * `cancelled` is the analyst closing the dialog; `failed` is there being no
 * shell to ask (a browser tab) or the shell call itself blowing up. Callers
 * fall back to the browser path on `failed` and simply stay put on `cancelled`.
 */
export type DesktopDialogResult =
  | { status: "picked"; path: string }
  | { status: "cancelled" }
  | { status: "failed" };

interface PywebviewWindow extends Window {
  pywebview?: { api?: PywebviewApi };
  __dataraCloseGuardWarn?: () => boolean;
}

/** Ask the app to show the unprotected-profile warning. */
export function warnUnprotectedClose(): void {
  window.dispatchEvent(new Event(CLOSE_GUARD_EVENT));
}

/**
 * Publish the global the desktop shell calls. Returns its own uninstaller so a
 * StrictMode double-mount (or an unmount) does not leave a stale handler.
 */
export function installDesktopCloseGuard(): () => void {
  const previous = (window as PywebviewWindow).__dataraCloseGuardWarn;
  const handler = (): boolean => {
    warnUnprotectedClose();
    return true;
  };
  (window as PywebviewWindow).__dataraCloseGuardWarn = handler;
  return () => {
    if ((window as PywebviewWindow).__dataraCloseGuardWarn === handler) {
      (window as PywebviewWindow).__dataraCloseGuardWarn = previous;
    }
  };
}

/**
 * "Cerrar igual": ask the shell to destroy the window. A browser tab has no
 * js_api, so this is a silent no-op there.
 */
export function confirmDesktopClose(): void {
  (window as PywebviewWindow).pywebview?.api?.confirm_close?.();
}

/** The shell's api object, or undefined in a browser tab or a shell too old to have it. */
function desktopApi(): PywebviewApi | undefined {
  return (window as PywebviewWindow).pywebview?.api;
}

/**
 * "Elegir carpeta…": open the OS folder picker (S7 / H5).
 *
 * The path comes back absolute. A cancelled dialog and a missing shell are
 * told apart so the caller can keep the analyst on the text field (cancel) or
 * hide the native button where there is no shell (failed).
 */
export async function pickDesktopFolder(): Promise<DesktopDialogResult> {
  const api = desktopApi();
  if (typeof api?.pick_folder !== "function") return { status: "failed" };
  try {
    const path = await api.pick_folder();
    return typeof path === "string" && path.length > 0
      ? { status: "picked", path }
      : { status: "cancelled" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * "Guardar como…": open the OS save dialog seeded with `suggestedName`
 * (S8 / H10). The path comes back absolute; the caller writes the bytes there.
 */
export async function saveDesktopFile(
  suggestedName: string,
): Promise<DesktopDialogResult> {
  const api = desktopApi();
  if (typeof api?.save_file !== "function") return { status: "failed" };
  try {
    const path = await api.save_file(suggestedName);
    return typeof path === "string" && path.length > 0
      ? { status: "picked", path }
      : { status: "cancelled" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * "Reiniciar Datara": ask the shell to start a replacement process and destroy
 * this window (S6 / H3). False when there is no shell or the relaunch could not
 * start, so the caller keeps the manual instruction on screen. The shell owns
 * the order — new process first, window second — so a failed spawn never
 * closes the only copy.
 */
export async function restartDesktopApp(): Promise<boolean> {
  const api = desktopApi();
  if (typeof api?.restart !== "function") return false;
  try {
    return (await api.restart()) === true;
  } catch {
    return false;
  }
}
