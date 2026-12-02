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

/**
 * The desktop close warning (S2/S3), mounted once above the router.
 *
 * The shell cancels a close of a passwordless profile and calls
 * `window.__dataraCloseGuardWarn`, which opens this dialog: the exact S2 copy,
 * reusing the app's `ConfirmDialog` instead of a native one so the words live
 * in `COPY`. "Cerrar igual" confirms back through `js_api` (the shell destroys
 * the window); "Poner una contraseña" is the safe path and routes to the lock
 * section. In a browser tab there is no shell and the dialog never opens.
 */
export function DesktopCloseGuard() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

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
      title={COPY.PROFILE.CLOSE_GUARD_TITLE}
      message={COPY.PROFILE.CLOSE_GUARD_BODY}
      confirmLabel={COPY.PROFILE.CLOSE_GUARD_CONFIRM}
      cancelLabel={COPY.PROFILE.CLOSE_GUARD_CANCEL}
      onConfirm={() => {
        setOpen(false);
        confirmDesktopClose();
      }}
      onCancel={() => {
        setOpen(false);
        navigate(LOCK_SECTION_PATH);
      }}
    />
  );
}
