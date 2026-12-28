import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "./ConfirmDialog";
import { COPY } from "../routes/setup/copy";
import {
  CLOSE_GUARD_EVENT,
  LOCK_SECTION_PATH,
  confirmDesktopClose,
  installDesktopCloseGuard,
} from "../lib/desktopBridge";
import { useRestartPending } from "../lib/restartPending";

/**
 * The desktop close warning (S2/S3), mounted once above the router.
 *
 * The shell cancels a close of a passwordless profile and calls
 * `window.__dataraCloseGuardWarn`, which opens this dialog: the exact S2 copy,
 * reusing the app's `ConfirmDialog` instead of a native one so the words live
 * in `COPY`. "Cerrar igual" confirms back through `js_api` (the shell destroys
 * the window); the proposed safe path is the secondary button. In a browser tab
 * there is no shell and the dialog never opens.
 *
 * The safe path depends on where the analyst is standing (H2 / S5): with a
 * restart pending after choosing a new data folder, the folder only applies on
 * the next boot, so closing and reopening is what resolves it and "Poner una
 * contraseña" would not. In that state the two actions swap — the secondary
 * button (also Escape) is the restart-consistent close, and the dialog says so
 * instead of routing to the lock section. `ConfirmDialog` fixes the danger skin
 * on its confirm button and reserves Escape for `onCancel`, so the restart
 * action rides the secondary/`onCancel` slot, exactly where the lock proposal
 * lives in the ordinary state.
 */
export function DesktopCloseGuard() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const restartPending = useRestartPending();

  useEffect(() => {
    const uninstall = installDesktopCloseGuard();
    const onWarn = () => setOpen(true);
    window.addEventListener(CLOSE_GUARD_EVENT, onWarn);
    return () => {
      window.removeEventListener(CLOSE_GUARD_EVENT, onWarn);
      uninstall();
    };
  }, []);

  return (
    <ConfirmDialog
      open={open}
      title={
        restartPending
          ? COPY.PROFILE.CLOSE_GUARD_RESTART_TITLE
          : COPY.PROFILE.CLOSE_GUARD_TITLE
      }
      message={
        restartPending
          ? COPY.PROFILE.CLOSE_GUARD_RESTART_BODY
          : COPY.PROFILE.CLOSE_GUARD_BODY
      }
      confirmLabel={
        restartPending
          ? COPY.PROFILE.CLOSE_GUARD_RESTART_STAY
          : COPY.PROFILE.CLOSE_GUARD_CONFIRM
      }
      cancelLabel={
        restartPending
          ? COPY.PROFILE.CLOSE_GUARD_RESTART_SAFE
          : COPY.PROFILE.CLOSE_GUARD_CANCEL
      }
      onConfirm={() => {
        // With a restart pending this is "Seguir aquí": just dismiss.
        setOpen(false);
        if (!restartPending) confirmDesktopClose();
      }}
      onCancel={() => {
        setOpen(false);
        // With a restart pending this is the safe path: close so the folder
        // applies. Without one it is the lock section, as before.
        if (restartPending) confirmDesktopClose();
        else navigate(LOCK_SECTION_PATH);
      }}
    />
  );
}
