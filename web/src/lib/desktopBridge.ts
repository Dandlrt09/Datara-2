/**
 * The browser <-> desktop-shell bridge for the close guard (S2/S3).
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
}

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
