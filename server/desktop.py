"""Desktop entry point: one binary that wears two hats.

**Hat one, no arguments: the application.** Start the API on a free loopback
port, show it in its own window, and stop the server when the window closes.

**Hat two, ``--sandbox-runner``: the sandbox child.** The parent spawns the
*executable itself* to run the code the model wrote. Running from source this is
not needed — the parent can spawn ``python -I -B server/sandbox_runner.py`` —
but inside a frozen bundle ``sys.executable`` *is* the application, so spawning
it without a flag would start a second copy of the server instead of the child.
See ``server/services/sandbox_local.py`` for the parent side.

The flag is checked before anything expensive is imported, so the child pays for
pandas and FastAPI only when it needs them (which is: pandas yes, FastAPI no).
"""

from __future__ import annotations

import base64
import enum
import json
import logging
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from collections.abc import Callable

from server.resources import is_frozen

logger = logging.getLogger(__name__)

# Passed to the frozen executable to make it behave as the sandbox child.
SANDBOX_RUNNER_FLAG = "--sandbox-runner"

# Serve without opening a window, until interrupted. This is the headless half of
# the same entry point: it makes a frozen build testable on a machine with no
# display (which is how the packaging is verified before it ever reaches
# Windows), and it is what a hosted deployment would run.
SERVE_ONLY_FLAG = "--serve-only"

# Loopback only. A desktop app that listened on 0.0.0.0 would publish the user's
# data and API to their whole network.
HOST = "127.0.0.1"

STARTUP_TIMEOUT_SECONDS = 15.0
SHUTDOWN_TIMEOUT_SECONDS = 10.0
_POLL_SECONDS = 0.05

# The JS global the frontend publishes (`web/src/lib/desktopBridge.ts`). The
# expression is truthy only when the warning actually rendered; the guard reads
# that and lets the close through when nothing is on screen to answer it, so a
# boot-time race can never trap the analyst (S2/S3).
CLOSE_GUARD_WARN_EXPRESSION = (
    "window.__dataraCloseGuardWarn && window.__dataraCloseGuardWarn()"
)

# How long the synchronous `closing` handler may wait on its own loopback server
# before giving up and letting the window close.
CLOSE_GUARD_PROBE_TIMEOUT_SECONDS = 5.0

# How long `restart` watches the replacement process before it trusts it enough
# to give up the only window. A spawned-process handle that is still alive after
# this short grace was not an immediate crash; a longer wait buys nothing and
# would delay every real restart.
RELAUNCH_GRACE_SECONDS = 0.5

# True once *this* process wrote ``DATARA_APP_URL`` (see ``publish_app_url``),
# as opposed to inheriting one an operator configured. ``_spawn_relaunch`` reads
# it to decide whether the value belongs to this shell and must not be passed to
# a replacement that will bind its own port (H12).
_APP_URL_PUBLISHED_BY_SHELL = False


def relaunch_command() -> list[str]:
    """The argv that starts another copy of this application (S6 / H3).

    Frozen, ``sys.executable`` *is* the app, so an empty argument list starts
    it. From source that interpreter would only open a REPL, so the same module
    is re-entered with ``-m`` — the entry point ``pyproject.toml`` documents
    (``uv run datara``) is the same ``server.desktop:main``. The exact original
    command line is not reused on purpose: ``sys.argv[0]`` is the console-script
    wrapper when the app is installed and the bare script path otherwise, and
    re-running either can drop the repository from ``sys.path``.
    """
    if is_frozen():
        return [sys.executable]
    return [sys.executable, "-m", "server.desktop"]


def _spawn_relaunch(command: list[str]) -> subprocess.Popen:
    """Start the replacement process without waiting for it.

    The child outlives this one: the window is destroyed right after and the
    server thread goes with it. Its standard streams are detached to
    ``DEVNULL`` because the frozen build is windowed: it has no console, so the
    replacement must not inherit handles the parent owns (a console the parent
    is about to lose, or a pipe that would keep this process's writers alive).
    ``close_fds`` does the same for every other descriptor. The returned
    ``Popen`` lets :meth:`DesktopShell.restart` watch the child for a short
    moment before it gives up the only window.

    The child's environment is this process's own, minus ``DATARA_APP_URL``
    **when this shell published it** (H12). The replacement asks the OS for a
    fresh free port and opens its window there; handing it the dead port would
    make ``publish_app_url`` see an "explicit" deployment it will not
    overwrite, so ``allowed_origins`` would keep trusting the old origin and
    every POST from the live window would come back ``csrf_origin_rejected``.
    The process itself keeps its published URL (the mailer still needs it), and
    a ``DATARA_APP_URL`` an operator configured is not ours to drop, so it
    stays. Do not "simplify" this by inheriting the environment: that is the
    defect this filter exists to prevent.
    """
    env = dict(os.environ)
    if _APP_URL_PUBLISHED_BY_SHELL:
        env.pop("DATARA_APP_URL", None)
    return subprocess.Popen(
        command,
        close_fds=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=env,
    )


def _dialog_path(result: object) -> str | None:
    """Normalize the value ``create_file_dialog`` returns.

    pywebview answers a tuple of paths (a one-item tuple in save mode) or
    ``None`` when the dialog was cancelled. Older versions answered a bare
    string; both shapes are accepted so a version drift is not a broken button.
    """
    if result is None:
        return None
    if isinstance(result, str):
        return result or None
    if isinstance(result, (list, tuple)):
        for item in result:
            if item:
                return str(item)
        return None
    return str(result) or None


def bind_loopback_socket(host: str = HOST) -> socket.socket:
    """Return a socket bound to a free port on the loopback interface.

    The socket comes back bound but **not** listening: uvicorn adopts it through
    ``run(sockets=[...])`` and calls ``listen()`` itself. Asking the OS for port
    0, closing the socket and handing the *number* to a second binder would leave
    a window in which another process can take the port; holding the socket the
    whole time closes that window.
    """
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, 0))
    return sock


def local_url(sock: socket.socket) -> str:
    """The URL the window should open, taken from the socket that is already bound."""
    return f"http://{HOST}:{sock.getsockname()[1]}"


def publish_app_url(url: str) -> str:
    """Point the links this process mails at the port it actually serves on.

    The mailer builds every verification and password-reset link from
    ``DATARA_APP_URL`` (``server/services/mailer.py``), and a desktop build only
    learns its port at runtime. Left alone, a packaged app mails links to the
    placeholder ``http://localhost:8000`` while it is serving somewhere else, so
    nobody who registers can prove their address.

    An explicitly configured ``DATARA_APP_URL`` always wins: a hosted deployment
    behind a proxy knows its public URL, and this loopback bind does not get to
    talk it out of that. Returns the URL that will be used.

    When this function is the one that assigns, it records that ownership in
    ``_APP_URL_PUBLISHED_BY_SHELL``. The value is good for this process only: a
    relaunched child binds its own port, so :func:`_spawn_relaunch` drops the
    value this shell wrote instead of passing it on (H12). An inherited value
    the operator configured is never claimed here.
    """
    global _APP_URL_PUBLISHED_BY_SHELL
    configured = os.environ.get("DATARA_APP_URL", "").strip()
    if configured:
        return configured.rstrip("/")
    os.environ["DATARA_APP_URL"] = url
    _APP_URL_PUBLISHED_BY_SHELL = True
    return url


class ProfileState(enum.Enum):
    """What the close guard knows about the local profile (H14).

    The three real states, plus the fail-safe one. ``NO_PROFILE`` is the first
    boot, before the analyst created anything: there is nothing to protect and
    closing is normal. ``PASSWORDLESS`` is the creation window the product
    forces the analyst through -- the only state the guard warns about.
    ``LOCKED`` is a profile that has a password. ``UNKNOWN`` is a probe that
    could not answer; the guard allows the close on it, so an unanswered probe
    never traps the analyst.
    """

    NO_PROFILE = "no_profile"
    PASSWORDLESS = "passwordless"
    LOCKED = "locked"
    UNKNOWN = "unknown"


def _profile_lock_state(base_url: str) -> ProfileState:
    """Ask the running server which of the profile states holds (S2/S3, H14).

    pywebview's ``closing`` event is synchronous, so the async store is not
    reachable from it. The app already answers this exact question over
    loopback (``GET /api/auth/local-profile``, unauthenticated on purpose), so
    the guard reuses that answer instead of reading the database a second time.

    The endpoint reports ``exists`` and ``locked`` separately, and that is what
    lets the guard tell an empty install from a profile without a password: the
    two used to collapse into a single boolean and made the close guard warn
    about a profile that did not exist yet (H14). ``exists`` is checked first,
    because both an absent profile and a passwordless one report
    ``locked: false``.

    Any failure reads as ``UNKNOWN``. The guard allows the close on it, so a
    probe that could not confirm the profile is passwordless never traps the
    analyst in a window they cannot close.
    """
    endpoint = base_url.rstrip("/") + "/api/auth/local-profile"
    try:
        with urllib.request.urlopen(
            endpoint, timeout=CLOSE_GUARD_PROBE_TIMEOUT_SECONDS
        ) as response:
            payload = json.load(response)
    except Exception:
        logger.warning(
            "Could not read the local profile lock; allowing the close",
            exc_info=True,
        )
        return ProfileState.UNKNOWN
    if not payload.get("exists"):
        return ProfileState.NO_PROFILE
    if payload.get("locked"):
        return ProfileState.LOCKED
    return ProfileState.PASSWORDLESS


def _start_daemon_thread(target: Callable[[], None]) -> None:
    """Run ``target`` on its own daemon thread.

    The ``closing`` handler runs on pywebview's GUI thread, where a window API
    call blocks the whole application (pywebview #1699; the fix, PR #1844, is
    unreleased). Handing the decision to a daemon thread is pywebview's own
    advice — "call them from another thread instead" — and keeps the process
    from waiting on a worker at exit.
    """
    threading.Thread(target=target, daemon=True).start()


class CloseGuard:
    """Cancel a window close only while an existing profile has no password (S1/S2/S3).

    The rule lives in a plain object with an injected ``lock_state`` reader and an
    injected thread hand-off: ``webview`` is a desktop extra, not a test
    dependency, so the decision has to be exercisable with no GUI toolkit
    installed. The reader answers a :class:`ProfileState`; only ``PASSWORDLESS``
    earns the warning (H14), because an install with no profile yet has nothing
    to protect and closing is normal. pywebview keeps the window open when a
    ``closing`` handler returns False, so the guard asks the frontend for the
    warning (its own S2 copy, through the app's ``ConfirmDialog``) and only lets
    the close through once the analyst confirmed it.
    """

    def __init__(
        self,
        *,
        lock_state: Callable[[], ProfileState],
        run_async: Callable[[Callable[[], None]], None] | None = None,
    ) -> None:
        self._lock_state = lock_state
        self._run_async = run_async or _start_daemon_thread
        self._confirmed = False
        self._allow_close = False
        self._window: object | None = None

    def attach(self, window: object) -> None:
        """Bind the window the guard warns in and destroys."""
        self._window = window

    def on_closing(self) -> bool:
        """``closing`` handler: True lets the window close, False cancels it.

        Runs on the GUI thread, so it must return immediately: no window API
        call (``evaluate_js``/``destroy`` deadlock there) and no blocking probe.
        An already-allowed close passes; every other close is cancelled and
        decided by ``_decide_close`` on a worker thread.
        """
        if self._confirmed or self._allow_close:
            return True
        self._run_async(self._decide_close)
        return False

    def confirm_close(self) -> None:
        """The frontend's "Cerrar igual", exposed over ``js_api`` (S2)."""
        self._confirmed = True
        self._destroy_window()

    def permit_close(self) -> None:
        """Mark the close allowed without destroying it (S6).

        ``restart`` destroys the window itself, but the ``closing`` event
        pywebview raises as the window goes down would otherwise be cancelled
        by this very guard. Setting the flag first lets that event pass.
        """
        self._allow_close = True

    def _decide_close(self) -> None:
        """Off the GUI thread: read the profile state, then warn or allow.

        Only a passwordless profile is worth a warning (H14): an empty install
        has nothing to protect, and a locked profile is already protected. A
        warning that could not render still lets the close through, so the
        guard never traps the analyst behind a dialog that never appeared.
        """
        if self._lock_state() is ProfileState.PASSWORDLESS:
            if not self._warn_frontend():
                self._allow_and_destroy()
        else:
            self._allow_and_destroy()

    def _allow_and_destroy(self) -> None:
        """Let the window close, marking the flag first so a re-entrant event passes."""
        self._allow_close = True
        self._destroy_window()

    def _warn_frontend(self) -> bool:
        """Ask the page to render the warning; False when it could not."""
        window = self._window
        evaluate = getattr(window, "evaluate_js", None)
        if not callable(evaluate):
            return False
        try:
            return bool(evaluate(CLOSE_GUARD_WARN_EXPRESSION))
        except Exception:
            logger.warning("Could not show the close warning", exc_info=True)
            return False

    def _destroy_window(self) -> None:
        window = self._window
        destroy = getattr(window, "destroy", None)
        if callable(destroy):
            destroy()


class DesktopShell:
    """The window's ``js_api`` surface pywebview exposes to the page (S6/S7/S8).

    pywebview publishes the public methods of this object as
    ``window.pywebview.api``. Kept to the few verbs the frontend calls, so the
    window object's internals are not spill-able into the page.

    The dialogs must never raise into the page: a cancelled dialog and a dialog
    that could not open both come back as ``None``, and a caller that only
    wanted a path behaves the same either way. ``save_file_bytes`` is the one
    that also writes, so it distinguishes the cancelled dialog from the failed
    one; ``restart`` is the exception that must not lie — it only destroys the
    window after the replacement process was started *and* survived a short
    startup grace, so a failed or immediately-crashing spawn leaves the analyst
    in a working app instead of a dead one.
    """

    def __init__(
        self,
        guard: CloseGuard,
        *,
        spawn: Callable[[list[str]], object | None] | None = None,
    ) -> None:
        self._guard = guard
        self._spawn = spawn or _spawn_relaunch
        self._window: object | None = None

    def attach(self, window: object) -> None:
        """Bind the window the dialogs and ``restart`` act on."""
        self._window = window

    def confirm_close(self) -> None:
        """The frontend's "Cerrar igual" (S2), unchanged by the additions."""
        self._guard.confirm_close()

    def pick_folder(self) -> str | None:
        """Open the OS folder picker: the absolute path, or None (S7 / H5)."""
        return self._dialog(save=False)

    def save_file(self, suggested_name: str = "") -> str | None:
        """Open the OS save dialog seeded with ``suggested_name`` (S8 / H10).

        Kept for a caller that only wants the destination path. A caller that
        already holds the bytes should use :meth:`save_file_bytes` instead, so
        the page never has to write through a second door.
        """
        return self._dialog(save=True, save_filename=suggested_name or "")

    def save_file_bytes(self, suggested_name: str, data_base64: str) -> dict:
        """Save ``data_base64``'s bytes where the analyst points the save dialog (S8 / H10).

        One call does the whole job: open the OS save dialog seeded with
        ``suggested_name``, write the decoded payload to the chosen path, and
        report the outcome. The caller never holds a path it must then write
        to, which is what left every download surface dead in the desktop
        build (H10).

        ``data_base64`` is the payload encoded as base64 because the bridge is
        JSON: pywebview's ``stringify`` (``webview/js/api.js``) turns an
        ``ArrayBuffer``/``Blob`` into ``{}`` and a ``Uint8Array`` into a list of
        individual numbers, so base64 is the only representation that reaches
        this method intact and without inflating binary data ~4x.

        Returns a JSON-safe dict the page can act on, never raising:

        - ``{"status": "saved", "path": <absolute path>}`` once the bytes are on
          disk;
        - ``{"status": "cancelled"}`` when the analyst dismissed the dialog;
        - ``{"status": "failed"}`` when there was no dialog to open, the
          payload could not be decoded, or the write itself failed.
        """
        try:
            payload = base64.b64decode(data_base64, validate=True)
        except Exception:
            logger.warning("Could not decode the file payload", exc_info=True)
            return {"status": "failed"}

        outcome, path = self._choose_path(
            save=True, save_filename=suggested_name or ""
        )
        if outcome == "cancelled":
            return {"status": "cancelled"}
        if outcome != "ok" or path is None:
            return {"status": "failed"}

        # Write to a temporary file in the destination's own directory and
        # rename it into place only once the payload is complete. Opening the
        # destination directly truncates it before the first byte lands, so a
        # failed or partial write would destroy the file the analyst already
        # had; the atomic rename replaces it in one step instead. A failure
        # removes the temporary and leaves the destination untouched.
        temp_path: str | None = None
        try:
            directory = os.path.dirname(path) or "."
            with tempfile.NamedTemporaryFile(
                "wb",
                dir=directory,
                prefix=".datara-save-",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temp_path = handle.name
                handle.write(payload)
            os.replace(temp_path, path)
            temp_path = None
        except Exception:
            logger.warning("Could not write the chosen file", exc_info=True)
            if temp_path is not None:
                try:
                    os.unlink(temp_path)
                except OSError:
                    logger.warning("Could not remove the partial file", exc_info=True)
            return {"status": "failed"}
        return {"status": "saved", "path": path}

    def restart(self) -> bool:
        """Start a new copy of the app and close this window (S6 / H3).

        Returns False without closing when the replacement could not be
        started or died immediately, so the button is never a one-way door. A
        successful spawn is not by itself proof of a relaunch: the child is
        watched for a short bounded moment and the window is only destroyed
        once it is still alive, because giving up the only window for a process
        that already crashed would leave the analyst with nothing. The
        listening port is not a concern: a new process asks the OS for its own
        free loopback port instead of taking this one over, so the two never
        fight for it.
        """
        try:
            process = self._spawn(relaunch_command())
        except Exception:
            logger.warning("Could not relaunch Datara", exc_info=True)
            return False
        if not self._child_still_alive(process):
            logger.warning("The relaunched Datara died before it could start")
            return False
        # The guard refuses every unconfirmed close; a restart is a close that
        # must not be refused by the app's own guard.
        self._guard.permit_close()
        self._destroy_window()
        return True

    def _child_still_alive(self, process: object | None) -> bool:
        """Whether the spawned replacement survived the startup grace.

        A ``Popen`` exposes ``poll``; an injected test double or a spawn seam
        that answers ``None`` has nothing to watch, and trusting it keeps the
        seam usable. The check is a short, bounded loop: one poll, then a few
        small sleeps until the grace is spent. It never waits for the server to
        answer -- that is the window's job -- only for an immediate crash.
        """
        poll = getattr(process, "poll", None)
        if not callable(poll):
            return True
        if poll() is not None:
            return False
        deadline = time.monotonic() + RELAUNCH_GRACE_SECONDS
        while time.monotonic() < deadline:
            time.sleep(_POLL_SECONDS)
            if poll() is not None:
                return False
        return True

    def _dialog(self, *, save: bool, save_filename: str = "") -> str | None:
        """Open a dialog and answer its path, or ``None`` (cancel or failure).

        The two ``None`` cases are deliberately conflated here: a caller that
        only wanted a path behaves the same whether the analysis cancelled or
        the toolkit failed, and telling the difference is not part of its
        contract. :meth:`_choose_path` carries the distinction for
        :meth:`save_file_bytes`, which does need it to map cancel vs failure.
        """
        return self._choose_path(save=save, save_filename=save_filename)[1]

    def _choose_path(
        self, *, save: bool, save_filename: str = ""
    ) -> tuple[str, str | None]:
        """Open the OS dialog and report ``(outcome, path)``.

        ``outcome`` is ``"ok"`` with the chosen path, ``"cancelled"`` when the
        analyst dismissed the dialog, or ``"failed"`` when there is no dialog
        API (a plain browser, or an older shell) or the toolkit raised. Never
        raises into the page: a dialog that cannot open is a failure, not a
        crash.
        """
        window = self._window
        create = getattr(window, "create_file_dialog", None)
        if not callable(create):
            return ("failed", None)
        try:
            import webview

            dialog_type = webview.SAVE_DIALOG if save else webview.FOLDER_DIALOG
            chosen = create(
                dialog_type,
                allow_multiple=False,
                **({"save_filename": save_filename} if save else {}),
            )
        except Exception:
            logger.warning("Desktop dialog failed", exc_info=True)
            return ("failed", None)
        path = _dialog_path(chosen)
        if path is None:
            return ("cancelled", None)
        return ("ok", path)

    def _destroy_window(self) -> None:
        window = self._window
        destroy = getattr(window, "destroy", None)
        if callable(destroy):
            destroy()


def _open_webview_window(url: str) -> None:
    """Show the app in its own window and block until the user closes it.

    ``webview`` is imported here rather than at module level so that the sandbox
    child never drags a GUI toolkit (or its system libraries) into a headless
    subprocess. The returned window is captured so the guard can subscribe to
    its ``closing`` event (S2/S3): a passwordless profile is asked before the
    window is allowed to disappear, and the analyst answers in the app itself.
    """
    import webview

    guard = CloseGuard(lock_state=lambda: _profile_lock_state(url))
    shell = DesktopShell(guard)
    window = webview.create_window(
        "Datara", url, width=1280, height=860, js_api=shell
    )
    guard.attach(window)
    shell.attach(window)
    window.events.closing += guard.on_closing
    webview.start()


def _wait_for_startup(server: object, timeout: float = STARTUP_TIMEOUT_SECONDS) -> bool:
    """Block until uvicorn reports itself started, or give up."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if getattr(server, "started", False):
            return True
        if getattr(server, "should_exit", False):
            return False
        time.sleep(_POLL_SECONDS)
    return False


def _stop_server(server: object, thread: threading.Thread, timeout: float = SHUTDOWN_TIMEOUT_SECONDS) -> bool:
    """Ask uvicorn to stop and wait for it. Returns False if it refuses to die.

    A graceful uvicorn shutdown hangs on open keep-alive connections — the
    webview holds exactly those — which is why the caller still has a hard exit
    in reserve instead of trusting this to return.
    """
    server.should_exit = True
    thread.join(timeout=timeout)
    return not thread.is_alive()


def run_desktop(*, open_window: Callable[[str], None] | None = None) -> bool:
    """Serve the app on a free port, show the window, and stop when it closes.

    ``open_window`` is the seam the tests use: it receives the URL and must block
    until the user closes the window (or return immediately, to simulate that).

    Returns True when the server stopped cleanly. False means the process should
    not wait around for it.
    """
    import uvicorn

    from server.api.main import app
    from server.logging_setup import configure_logging

    # Before uvicorn, and before anything can log: a frozen windowed build has no
    # usable stderr, so the app's records have to reach a file or they vanish.
    # uvicorn is told not to install its own logging config so it cannot undo this
    # (the lifespan's configure_logging call then finds a configured root and
    # stays a no-op, which is what its guard is for).
    configure_logging()

    sock = bind_loopback_socket()
    url = local_url(sock)
    # Before the server takes a single request: the mail sent to prove an address
    # has to point back at the port this process just bound.
    publish_app_url(url)
    # The packaged app IS the local deployment (F1/T2b, D2): one analyst on
    # their own machine, so it opts in to the local profile. ``setdefault``
    # never overwrites an explicit value, and a bare uvicorn run never reaches
    # this line -- it keeps the hosted default from ``get_mode``.
    os.environ.setdefault("DATARA_MODE", "local")
    config = uvicorn.Config(app, log_config=None)
    server = uvicorn.Server(config)
    thread = threading.Thread(
        target=server.run,
        kwargs={"sockets": [sock]},
        name="datara-server",
        daemon=True,
    )
    thread.start()

    if not _wait_for_startup(server):
        logger.error("Server did not start within %.0fs — closing", STARTUP_TIMEOUT_SECONDS)
        _stop_server(server, thread)
        return False

    logger.info("Datara is serving on %s", url)
    try:
        (open_window or _open_webview_window)(url)
    finally:
        # Runs even if the window blew up: the window is the app's whole life, so
        # whatever happens to it, the server must not outlive it.
        stopped = _stop_server(server, thread)
        if not stopped:
            logger.warning("Server did not stop within %.0fs", SHUTDOWN_TIMEOUT_SECONDS)
    return stopped


def _serve_until_interrupted(url: str) -> None:
    """Stand-in for the window in server-only mode: block until Ctrl+C.

    Kept as its own function so it can be substituted the same way the window is
    in tests.
    """
    logger.info("Serving on %s — server-only mode, stop with Ctrl+C", url)
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        logger.info("Interrupted — shutting down")


def run_server_only() -> bool:
    """Serve the application with no window, until interrupted."""
    return run_desktop(open_window=_serve_until_interrupted)


def main(argv: list[str] | None = None) -> int:
    """Dispatch on the command line and return a process exit code."""
    args = sys.argv[1:] if argv is None else list(argv)

    if SANDBOX_RUNNER_FLAG in args:
        from server.sandbox_runner import main as sandbox_main

        sandbox_main()
        return 0

    started = run_server_only() if SERVE_ONLY_FLAG in args else run_desktop()
    if not started:
        # uvicorn is stuck on connections the webview left open. The user closed
        # the window, so the process has to die now: leaving it alive in the
        # background is the exact failure that was already suffered here by hand.
        os._exit(0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
