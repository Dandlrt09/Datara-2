"""The desktop entry point: two hats, a free port, and a window that owns the process.

``run_desktop`` is tested against a real uvicorn server on a real loopback
socket, with the window replaced by a callable. That is the seam that matters:
the promise being pinned is "when the window closes, the server is gone", and
the only honest way to check it is to watch the port afterwards.
"""

from __future__ import annotations

import base64
import io
import json
import os
import socket
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

from server import desktop
from server import sandbox_runner
from server.app_mode import get_mode
from server.services.mailer import resolve_app_url

REPO_ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def isolated_env(monkeypatch, tmp_path):
    """Keep the server away from the developer's real database and uploads."""
    before_mode = os.environ.get("DATARA_MODE")

    def _apply():
        monkeypatch.setenv("DATARA_DB_PATH", str(tmp_path / "datara.db"))
        monkeypatch.setenv("DATARA_UPLOADS_DIR", str(tmp_path / "uploads"))
        return tmp_path

    yield _apply

    # ``run_desktop`` writes DATARA_MODE to the process environment, which is
    # right for the real app (it lives as long as the process) and wrong here: a
    # leaked value would decide the mode for every test that runs afterwards, and
    # every mail route is refused outside hosted mode. monkeypatch cannot undo a
    # variable that was absent when the test started, hence this snapshot.
    if before_mode is None:
        os.environ.pop("DATARA_MODE", None)
    else:
        os.environ["DATARA_MODE"] = before_mode


@pytest.fixture
def published_app_url_flag(monkeypatch):
    """Pin the desktop module's "this shell wrote DATARA_APP_URL" flag.

    ``publish_app_url`` flips it as a side effect, so a test that publishes must
    not leak the ownership into the next one. ``raising=False`` lets the pin
    exist even before the flag does, so the RED run fails for the behaviour and
    not for a missing attribute.
    """
    monkeypatch.setattr(desktop, "_APP_URL_PUBLISHED_BY_SHELL", False, raising=False)


def _port_is_free(port: int) -> bool:
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        probe.bind((desktop.HOST, port))
        return True
    except OSError:
        return False
    finally:
        probe.close()


class TestSocketSelection:
    def test_binds_a_free_port_on_the_loopback_interface(self):
        sock = desktop.bind_loopback_socket()
        try:
            host, port = sock.getsockname()
            assert host == "127.0.0.1"
            assert port != 0
        finally:
            sock.close()

    def test_url_uses_the_port_that_was_actually_bound(self):
        sock = desktop.bind_loopback_socket()
        try:
            assert desktop.local_url(sock).endswith(f":{sock.getsockname()[1]}")
            assert desktop.local_url(sock).startswith("http://127.0.0.1:")
        finally:
            sock.close()

    def test_two_sockets_do_not_collide(self):
        # The whole reason for binding instead of guessing a port number.
        first = desktop.bind_loopback_socket()
        second = desktop.bind_loopback_socket()
        try:
            assert first.getsockname()[1] != second.getsockname()[1]
        finally:
            first.close()
            second.close()


class TestWindowOwnsTheProcess:
    def test_serves_the_app_and_stops_when_the_window_closes(self, isolated_env):
        isolated_env()
        seen: dict[str, object] = {}

        def fake_window(url: str) -> None:
            # The window is a browser: it has to actually reach the server.
            with urllib.request.urlopen(url + "/", timeout=10) as response:
                seen["status"] = response.status

        assert desktop.run_desktop(open_window=fake_window) is True
        assert seen["status"] == 200

    def test_the_port_is_released_once_the_window_closes(self, isolated_env):
        isolated_env()
        ports: list[int] = []

        def fake_window(url: str) -> None:
            ports.append(int(url.rsplit(":", 1)[1]))

        desktop.run_desktop(open_window=fake_window)
        assert _port_is_free(ports[0])

    def test_a_window_that_dies_still_takes_the_server_with_it(self, isolated_env):
        isolated_env()
        ports: list[int] = []

        def exploding_window(url: str) -> None:
            ports.append(int(url.rsplit(":", 1)[1]))
            raise RuntimeError("window crashed")

        with pytest.raises(RuntimeError, match="window crashed"):
            desktop.run_desktop(open_window=exploding_window)

        # The exception leaves run_desktop, but the server must not survive it:
        # otherwise the user's next launch collides with a zombie on the port.
        assert _port_is_free(ports[0])


class TestMailedLinksUseTheRealPort:
    """A desktop build picks its port at runtime, so the links it mails must follow it.

    The mailer builds every verification and reset link from DATARA_APP_URL. When
    that is left at its placeholder the packaged app mails links to
    ``http://localhost:8000`` while it is actually serving somewhere else, and a
    new user can never prove their address. Found in the T7 acceptance run on
    Windows (06/11/2026): the link only worked after editing the port by hand.
    """

    def test_the_mailed_link_uses_the_port_the_app_serves_on(self, isolated_env, monkeypatch):
        isolated_env()
        monkeypatch.delenv("DATARA_APP_URL", raising=False)
        seen: dict[str, str] = {}

        def fake_window(url: str) -> None:
            seen["served"] = url
            # Exactly what the mailer would put in the verification mail.
            seen["mailed"] = resolve_app_url()

        assert desktop.run_desktop(open_window=fake_window) is True
        assert seen["mailed"] == seen["served"]

    def test_a_configured_app_url_is_not_overwritten(self, isolated_env, monkeypatch):
        # A hosted deployment behind a proxy knows its public URL; the loopback
        # bind must not talk it out of that.
        isolated_env()
        monkeypatch.setenv("DATARA_APP_URL", "https://datara.app/")
        seen: dict[str, str] = {}

        def fake_window(url: str) -> None:
            seen["mailed"] = resolve_app_url()

        desktop.run_desktop(open_window=fake_window)
        assert seen["mailed"] == "https://datara.app"

    def test_publishing_keeps_the_url_in_this_process_environment(
        self, monkeypatch, published_app_url_flag
    ):
        # The parent needs its own published URL while it runs: the mailer builds
        # verification links from it in this process. Not handing it to the
        # *child* is a relaunch concern, not a reason to forget it here.
        monkeypatch.delenv("DATARA_APP_URL", raising=False)

        assert (
            desktop.publish_app_url("http://127.0.0.1:53557")
            == "http://127.0.0.1:53557"
        )
        assert os.environ["DATARA_APP_URL"] == "http://127.0.0.1:53557"
        assert desktop._APP_URL_PUBLISHED_BY_SHELL is True

    def test_a_configured_app_url_is_returned_untouched(
        self, monkeypatch, published_app_url_flag
    ):
        # A hosted deployment behind a proxy (or a developer who exported the
        # variable) already knows the public URL; the loopback bind only
        # publishes when nothing was configured, and must not claim ownership of
        # a value it did not write.
        monkeypatch.setenv("DATARA_APP_URL", "https://datara.example/")

        assert (
            desktop.publish_app_url("http://127.0.0.1:53557")
            == "https://datara.example"
        )
        assert os.environ["DATARA_APP_URL"] == "https://datara.example/"
        assert desktop._APP_URL_PUBLISHED_BY_SHELL is False


class TestDeploymentMode:
    """The packaged app IS the local deployment (F1 / T2b, D2).

    ``run_desktop`` is the one place that opts in to ``DATARA_MODE=local``, and
    it must never talk a hosting operator out of an explicit value.
    """

    def test_a_default_run_serves_in_local_mode(self, isolated_env, monkeypatch):
        isolated_env()
        monkeypatch.delenv("DATARA_MODE", raising=False)
        seen: dict[str, str] = {}

        def fake_window(url: str) -> None:
            seen["mode"] = get_mode()

        desktop.run_desktop(open_window=fake_window)
        assert seen["mode"] == "local"

    def test_an_explicit_mode_is_not_overwritten(self, isolated_env, monkeypatch):
        isolated_env()
        monkeypatch.setenv("DATARA_MODE", "hosted")
        seen: dict[str, str] = {}

        def fake_window(url: str) -> None:
            seen["mode"] = get_mode()

        desktop.run_desktop(open_window=fake_window)
        assert seen["mode"] == "hosted"


class TestArgumentDispatch:
    def test_the_runner_flag_runs_the_sandbox_child(self, monkeypatch):
        called: list[bool] = []
        monkeypatch.setattr(sandbox_runner, "main", lambda: called.append(True))

        assert desktop.main([desktop.SANDBOX_RUNNER_FLAG]) == 0
        assert called == [True]

    def test_no_flag_runs_the_application(self, monkeypatch):
        called: list[bool] = []
        monkeypatch.setattr(desktop, "run_desktop", lambda **_: called.append(True) or True)

        assert desktop.main([]) == 0
        assert called == [True]

    def test_the_runner_flag_is_recognised_next_to_other_arguments(self, monkeypatch):
        called: list[bool] = []
        monkeypatch.setattr(sandbox_runner, "main", lambda: called.append(True))

        assert desktop.main(["--verbose", desktop.SANDBOX_RUNNER_FLAG]) == 0
        assert called == [True]

    def test_importing_the_entry_point_does_not_pull_the_web_stack(self):
        # In a frozen build the sandbox child *is* this module, and it is spawned
        # for every code execution. Importing FastAPI, uvicorn or a GUI toolkit
        # here would be paid on the user's own machine, on every question.
        probe = subprocess.run(
            [
                sys.executable,
                "-c",
                "import server.desktop, sys; "
                "print('fastapi' in sys.modules, 'uvicorn' in sys.modules, "
                "'webview' in sys.modules)",
            ],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=180,
        )
        assert probe.returncode == 0, probe.stderr
        assert probe.stdout.strip() == "False False False"


class TestServerOnlyMode:
    def test_serves_without_touching_the_window_toolkit(self, monkeypatch, isolated_env):
        # The mode exists so a frozen build can be exercised where there is no
        # display: it must therefore never reach for pywebview.
        isolated_env()

        def forbidden(url: str) -> None:
            raise AssertionError("the window toolkit must not be used here")

        monkeypatch.setattr(desktop, "_open_webview_window", forbidden)
        monkeypatch.setattr(desktop, "_serve_until_interrupted", lambda url: None)

        assert desktop.run_server_only() is True

    def test_the_flag_replaces_the_window_instead_of_joining_it(self, monkeypatch):
        calls: list[str] = []
        monkeypatch.setattr(desktop, "run_server_only", lambda: True)
        monkeypatch.setattr(desktop, "run_desktop", lambda **_: calls.append("window") or True)

        assert desktop.main([desktop.SERVE_ONLY_FLAG]) == 0
        assert calls == []


class _FakeClosingEvent:
    """Stand-in for ``pywebview``'s event: ``+=`` subscribes a handler."""

    def __init__(self) -> None:
        self.handlers: list = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self


class _FakeWindow:
    """The slice of a ``pywebview`` window the guard touches."""

    def __init__(self, *, warn_rendered: bool = True) -> None:
        self.events = SimpleNamespace(closing=_FakeClosingEvent())
        self.destroyed = False
        self.evaluated: list[str] = []
        self.js_api = None
        self._warn_rendered = warn_rendered

    def evaluate_js(self, expression: str) -> bool:
        self.evaluated.append(expression)
        return self._warn_rendered

    def destroy(self) -> None:
        self.destroyed = True


class _FakeWebviewModule:
    """A ``webview`` module that never opens a real window."""

    def __init__(self, window: _FakeWindow) -> None:
        self._window = window
        self.created: dict = {}
        self.started = False

    def create_window(self, title: str, url: str, **kwargs):
        self.created = {"title": title, "url": url, **kwargs}
        self._window.js_api = kwargs.get("js_api")
        return self._window

    def start(self) -> None:
        self.started = True


class _DeferredRunner:
    """Capture the guard's worker instead of starting a real thread.

    The hand-off is the seam under test: the calling (GUI) thread must come
    back with no window API touched and no probe run, and only the captured
    callable may probe or warn.
    """

    def __init__(self) -> None:
        self.pending: list = []

    def __call__(self, target) -> None:
        self.pending.append(target)

    def run(self) -> None:
        while self.pending:
            self.pending.pop(0)()


class TestCloseGuardDecision:
    """The passwordless-close rule, without pywebview installed (S1/S2/S3).

    ``webview`` is a desktop extra, not part of the project venv, so the rule
    lives in a plain object with an injected ``lock_state`` reader and an injected
    thread hand-off. pywebview calls ``closing`` on the GUI thread, where
    ``evaluate_js``/``destroy`` deadlock (pywebview #1699; PR #1844 unreleased),
    so what is pinned is: the handler never probes or touches the window on the
    calling thread; the worker hands off to read the profile state, then warns a
    passwordless profile or lets any other state close.
    """

    def _guard(self, *, state: desktop.ProfileState, warn_rendered: bool = True):
        window = _FakeWindow(warn_rendered=warn_rendered)
        runner = _DeferredRunner()
        probes: list[bool] = []

        def lock_state() -> desktop.ProfileState:
            probes.append(True)
            return state

        guard = desktop.CloseGuard(lock_state=lock_state, run_async=runner)
        guard.attach(window)
        return guard, window, runner, probes

    def test_on_closing_returns_immediately_without_touching_the_window(self):
        guard, window, runner, probes = self._guard(
            state=desktop.ProfileState.PASSWORDLESS
        )

        assert guard.on_closing() is False
        # Nothing happened on the calling thread: no probe (no blocking I/O) and
        # no window API call (no deadlock), only a hand-off.
        assert probes == []
        assert window.evaluated == []
        assert window.destroyed is False
        assert len(runner.pending) == 1

    def test_the_worker_warns_a_passwordless_profile(self):
        guard, window, runner, probes = self._guard(
            state=desktop.ProfileState.PASSWORDLESS
        )

        guard.on_closing()
        runner.run()

        assert probes == [True]
        assert window.evaluated == [desktop.CLOSE_GUARD_WARN_EXPRESSION]
        # The warning is on screen; the window stays open for the analyst.
        assert window.destroyed is False
        assert guard.on_closing() is False

    def test_the_worker_allows_a_locked_profile_and_destroys_the_window(self):
        guard, window, runner, probes = self._guard(state=desktop.ProfileState.LOCKED)

        assert guard.on_closing() is False
        runner.run()

        assert probes == [True]
        assert window.evaluated == []
        assert window.destroyed is True
        # The allow flag survives, so a second close event passes straight through.
        assert guard.on_closing() is True

    def test_a_confirmed_close_is_allowed_and_destroys_the_window(self):
        guard, window, _runner, _probes = self._guard(
            state=desktop.ProfileState.PASSWORDLESS
        )

        guard.confirm_close()

        assert window.destroyed is True
        assert guard.on_closing() is True

    def test_the_worker_allows_when_the_warning_renders_nothing(self):
        # The app was still booting: evaluate_js answered falsy, so nothing is
        # on screen to click and the worker must let the close through.
        guard, window, runner, _probes = self._guard(
            state=desktop.ProfileState.PASSWORDLESS, warn_rendered=False
        )

        guard.on_closing()
        runner.run()

        assert window.evaluated == [desktop.CLOSE_GUARD_WARN_EXPRESSION]
        assert window.destroyed is True
        assert guard.on_closing() is True

    def test_the_worker_allows_when_the_window_raises_while_warning(self):
        window = _FakeWindow()

        def explode(_expression: str) -> bool:
            raise RuntimeError("window is gone")

        window.evaluate_js = explode  # type: ignore[method-assign]
        runner = _DeferredRunner()
        guard = desktop.CloseGuard(
            lock_state=lambda: desktop.ProfileState.PASSWORDLESS, run_async=runner
        )
        guard.attach(window)

        guard.on_closing()
        runner.run()

        assert window.destroyed is True
        assert guard.on_closing() is True


class TestProfileLockStateProbe:
    """The loopback question the synchronous ``closing`` handler asks.

    The answer is a three-way state (H14): ``NO_PROFILE`` while the install is
    still empty, ``PASSWORDLESS`` for the profile the product is forcing a
    password onto, and ``LOCKED`` once it has one. A probe that cannot answer is
    ``UNKNOWN``, which the guard reads as "do not trap the analyst".
    """

    def _answer(self, monkeypatch, payload: dict) -> None:
        def fake_urlopen(url: str, timeout: float | None = None):
            assert url.endswith("/api/auth/local-profile")

            class _Response:
                def __enter__(self):
                    return io.BytesIO(json.dumps(payload).encode())

                def __exit__(self, *exc):
                    return False

            return _Response()

        monkeypatch.setattr(desktop.urllib.request, "urlopen", fake_urlopen)

    def test_reports_a_profile_without_a_password(self, monkeypatch):
        self._answer(monkeypatch, {"exists": True, "locked": False})

        assert (
            desktop._profile_lock_state("http://127.0.0.1:8000")
            is desktop.ProfileState.PASSWORDLESS
        )

    def test_reports_no_profile_before_anything_was_created(self, monkeypatch):
        self._answer(monkeypatch, {"exists": False, "locked": False})

        assert (
            desktop._profile_lock_state("http://127.0.0.1:8000")
            is desktop.ProfileState.NO_PROFILE
        )

    def test_reports_a_locked_profile(self, monkeypatch):
        self._answer(monkeypatch, {"exists": True, "locked": True})

        assert (
            desktop._profile_lock_state("http://127.0.0.1:8000")
            is desktop.ProfileState.LOCKED
        )

    def test_a_probe_that_cannot_reach_the_server_is_unknown(self):
        # Fail open: a guard that could not confirm the profile is passwordless
        # must never trap the analyst in a window they cannot close.
        sock = desktop.bind_loopback_socket()
        port = sock.getsockname()[1]
        sock.close()

        assert (
            desktop._profile_lock_state(f"http://127.0.0.1:{port}")
            is desktop.ProfileState.UNKNOWN
        )


class TestCloseGuardProfileStates:
    """H14: closing an install with no profile is normal, not a warning.

    The 0.2.9 validation found the profile table empty and the status endpoint
    answering ``exists: false, locked: false``, yet closing the app still showed
    "Tu perfil no está protegido" -- a body about a password that did not exist
    yet. A single boolean collapsed "no profile" into "passwordless" and the
    guard warned in both. These tests compose the real loopback probe (with the
    HTTP answer faked) and the window wiring, so the decision under test is the
    one the app really takes.
    """

    def _close_with(
        self, monkeypatch, *, payload: dict | None = None, fail: bool = False
    ):
        window = _FakeWindow()
        webview = _FakeWebviewModule(window)
        monkeypatch.setitem(sys.modules, "webview", webview)

        if fail:

            def fake_urlopen(url: str, timeout: float | None = None):
                raise urllib.error.URLError("server is gone")

        else:

            def fake_urlopen(url: str, timeout: float | None = None):
                assert url.endswith("/api/auth/local-profile")

                class _Response:
                    def __enter__(self):
                        return io.BytesIO(json.dumps(payload).encode())

                    def __exit__(self, *exc):
                        return False

                return _Response()

        monkeypatch.setattr(desktop.urllib.request, "urlopen", fake_urlopen)
        # Run the guard's worker inline so the decision is deterministic.
        monkeypatch.setattr(desktop, "_start_daemon_thread", lambda target: target())

        desktop._open_webview_window("http://127.0.0.1:8000")
        return window, window.events.closing.handlers[0]

    def test_no_profile_closes_without_a_warning(self, monkeypatch):
        window, handler = self._close_with(
            monkeypatch, payload={"exists": False, "locked": False}
        )

        assert handler() is False
        assert window.evaluated == []
        assert window.destroyed is True
        assert handler() is True

    def test_a_passwordless_profile_is_warned(self, monkeypatch):
        window, handler = self._close_with(
            monkeypatch, payload={"exists": True, "locked": False}
        )

        assert handler() is False
        assert window.evaluated == [desktop.CLOSE_GUARD_WARN_EXPRESSION]
        assert window.destroyed is False
        assert handler() is False

    def test_a_locked_profile_closes_without_a_warning(self, monkeypatch):
        window, handler = self._close_with(
            monkeypatch, payload={"exists": True, "locked": True}
        )

        assert handler() is False
        assert window.evaluated == []
        assert window.destroyed is True
        assert handler() is True

    def test_a_probe_that_cannot_answer_never_traps_the_analyst(self, monkeypatch):
        window, handler = self._close_with(monkeypatch, fail=True)

        assert handler() is False
        assert window.evaluated == []
        assert window.destroyed is True
        assert handler() is True


class TestWebviewWindowWiring:
    """The adapter pywebview sees: capture the window, attach ``closing``, expose js_api."""

    def test_captures_the_window_and_subscribes_the_closing_handler(self, monkeypatch):
        window = _FakeWindow()
        webview = _FakeWebviewModule(window)
        monkeypatch.setitem(sys.modules, "webview", webview)
        monkeypatch.setattr(
            desktop, "_profile_lock_state", lambda url: desktop.ProfileState.PASSWORDLESS
        )
        # Run the guard's worker inline so the wiring is deterministic.
        monkeypatch.setattr(desktop, "_start_daemon_thread", lambda target: target())

        desktop._open_webview_window("http://127.0.0.1:8000")

        assert webview.started is True
        assert webview.created["url"] == "http://127.0.0.1:8000"
        assert len(window.events.closing.handlers) == 1
        # The passwordless profile: the handler cancels the close and defers to
        # the worker, which asks for the warning off the GUI thread.
        assert window.events.closing.handlers[0]() is False
        assert window.evaluated == [desktop.CLOSE_GUARD_WARN_EXPRESSION]
        assert window.destroyed is False
        # The frontend's "Cerrar igual" comes back through the exposed js_api.
        window.js_api.confirm_close()
        assert window.destroyed is True

    def test_a_locked_profile_lets_the_worker_close_the_window(self, monkeypatch):
        window = _FakeWindow()
        webview = _FakeWebviewModule(window)
        monkeypatch.setitem(sys.modules, "webview", webview)
        monkeypatch.setattr(
            desktop, "_profile_lock_state", lambda url: desktop.ProfileState.LOCKED
        )
        monkeypatch.setattr(desktop, "_start_daemon_thread", lambda target: target())

        desktop._open_webview_window("http://127.0.0.1:8000")

        handler = window.events.closing.handlers[0]
        assert handler() is False
        assert window.evaluated == []
        assert window.destroyed is True
        # The allow flag survives, so a later close event is not re-deferred.
        assert handler() is True

    def test_the_window_js_api_exposes_the_desktop_shell(self, monkeypatch):
        # The same object carries the close guard and the new folder/save/restart
        # verbs: the page reaches all of them through ``window.pywebview.api``.
        window = _FakeWindow()
        webview = _FakeWebviewModule(window)
        monkeypatch.setitem(sys.modules, "webview", webview)
        monkeypatch.setattr(
            desktop, "_profile_lock_state", lambda url: desktop.ProfileState.LOCKED
        )

        desktop._open_webview_window("http://127.0.0.1:8000")

        for name in ("confirm_close", "pick_folder", "save_file", "save_file_bytes", "restart"):
            assert callable(getattr(window.js_api, name))


class _FakeDialogWindow:
    """The slice of a ``pywebview`` window the shell's dialogs and restart touch."""

    def __init__(self, *, dialog_result=None, dialog_error=None) -> None:
        self.dialog_result = dialog_result
        self.dialog_error = dialog_error
        self.dialog_calls: list[tuple[object, dict]] = []
        self.destroyed = False
        self.destroy_calls = 0
        self.events = SimpleNamespace(closing=_FakeClosingEvent())
        self.js_api = None

    def create_file_dialog(self, dialog_type, **kwargs):
        self.dialog_calls.append((dialog_type, kwargs))
        if self.dialog_error is not None:
            raise self.dialog_error
        return self.dialog_result

    def destroy(self) -> None:
        self.destroy_calls += 1
        self.destroyed = True


class _FakeDialogWebviewModule:
    """A ``webview`` module just for its dialog-type constants."""

    FOLDER_DIALOG = 1
    SAVE_DIALOG = 2


def _shell_for(window, *, spawn=None):
    guard = desktop.CloseGuard(
        lock_state=lambda: desktop.ProfileState.LOCKED, run_async=lambda target: None
    )
    shell = desktop.DesktopShell(guard, spawn=spawn or (lambda command: None))
    shell.attach(window)
    return shell, guard


class TestRelaunchCommand:
    """How the app asks for another copy of itself (S6 / H3)."""

    def test_a_frozen_build_relaunches_the_executable_itself(self, monkeypatch):
        monkeypatch.setattr(desktop, "is_frozen", lambda: True)

        assert desktop.relaunch_command() == [sys.executable]

    def test_from_source_reenters_the_module_with_the_same_interpreter(self, monkeypatch):
        # ``sys.argv[0]`` is the console-script wrapper when installed and the
        # script path otherwise; re-running either can drop the repository from
        # ``sys.path``. ``-m`` re-enters the documented source entry point.
        monkeypatch.setattr(desktop, "is_frozen", lambda: False)

        assert desktop.relaunch_command() == [
            sys.executable,
            "-m",
            "server.desktop",
        ]


class TestDialogPathNormalization:
    """pywebview answers a tuple, sometimes a bare string, or None."""

    def test_a_bare_string_is_accepted(self):
        assert desktop._dialog_path("/tmp/tabla.csv") == "/tmp/tabla.csv"

    def test_none_and_empty_selections_are_cancellations(self):
        assert desktop._dialog_path(None) is None
        assert desktop._dialog_path(()) is None

    def test_a_single_element_tuple_returns_its_path(self):
        assert desktop._dialog_path(("/tmp/datos",)) == "/tmp/datos"


class TestShellFolderDialog:
    """``pick_folder``: the OS folder picker behind a never-raising contract (S7/H5)."""

    def test_returns_the_absolute_path_the_dialog_chose(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=("/home/ana/datos",))
        shell, _guard = _shell_for(window)

        assert shell.pick_folder() == "/home/ana/datos"
        (dialog_type, kwargs), = window.dialog_calls
        assert dialog_type == _FakeDialogWebviewModule.FOLDER_DIALOG
        assert kwargs["allow_multiple"] is False
        # The save-only kwarg must not leak into the folder dialog.
        assert "save_filename" not in kwargs

    def test_a_cancelled_dialog_returns_none(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=None)
        shell, _guard = _shell_for(window)

        assert shell.pick_folder() is None

    def test_an_empty_selection_returns_none(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=())
        shell, _guard = _shell_for(window)

        assert shell.pick_folder() is None

    def test_a_dialog_that_explodes_never_raises_into_the_page(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_error=RuntimeError("no display"))
        shell, _guard = _shell_for(window)

        assert shell.pick_folder() is None

    def test_a_window_without_the_dialog_api_returns_none(self):
        shell, _guard = _shell_for(SimpleNamespace())

        assert shell.pick_folder() is None


class TestShellSaveDialog:
    """``save_file``: the OS save dialog seeded with the suggested name (S8/H10)."""

    def test_returns_the_path_and_seeds_the_suggested_name(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=("/home/ana/tabla.csv",))
        shell, _guard = _shell_for(window)

        assert shell.save_file("tabla.csv") == "/home/ana/tabla.csv"
        (dialog_type, kwargs), = window.dialog_calls
        assert dialog_type == _FakeDialogWebviewModule.SAVE_DIALOG
        assert kwargs["save_filename"] == "tabla.csv"

    def test_a_cancelled_save_returns_none(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=None)
        shell, _guard = _shell_for(window)

        assert shell.save_file("grafico.png") is None

    def test_a_save_dialog_that_explodes_never_raises(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_error=RuntimeError("no display"))
        shell, _guard = _shell_for(window)

        assert shell.save_file("analisis.md") is None


class TestShellSaveBytes:
    """``save_file_bytes``: dialog, write and outcome in one never-raising call (S8/H10).

    The page must not hold a path and then write through a second door: the
    shell opens the save dialog seeded with the suggested name and writes the
    caller's bytes to whatever path the analyst chose. pywebview serializes
    js_api arguments as JSON (``webview/js/api.js``), where a Blob or an
    ArrayBuffer becomes ``{}`` and a Uint8Array becomes a huge list of numbers;
    base64 is the one transport that survives the bridge intact, so the bytes
    arrive encoded and are decoded here.
    """

    def test_writes_the_exact_bytes_to_the_chosen_path(self, monkeypatch, tmp_path):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        target = tmp_path / "salida.bin"
        # Every byte value, so an encoding that mangled NULs or high bytes shows.
        payload = bytes(range(256))
        window = _FakeDialogWindow(dialog_result=(str(target),))
        shell, _guard = _shell_for(window)

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(payload).decode("ascii")
        )

        assert result == {"status": "saved", "path": str(target)}
        assert target.read_bytes() == payload
        (dialog_type, kwargs), = window.dialog_calls
        assert dialog_type == _FakeDialogWebviewModule.SAVE_DIALOG
        assert kwargs["save_filename"] == "salida.bin"

    def test_a_cancelled_dialog_writes_nothing(self, monkeypatch, tmp_path):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_result=None)
        shell, _guard = _shell_for(window)

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(b"datos").decode("ascii")
        )

        assert result == {"status": "cancelled"}
        assert list(tmp_path.iterdir()) == []

    def test_an_unwritable_path_reports_failure_without_raising(
        self, monkeypatch, tmp_path
    ):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        # The parent directory does not exist, so ``open`` raises OSError.
        missing = tmp_path / "no-existe" / "salida.bin"
        window = _FakeDialogWindow(dialog_result=(str(missing),))
        shell, _guard = _shell_for(window)

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(b"datos").decode("ascii")
        )

        assert result == {"status": "failed"}
        assert not missing.exists()

    def test_a_dialog_that_never_opens_is_a_failure_not_a_cancel(self):
        # No window or no dialog API: the analyst never got to cancel.
        shell, _guard = _shell_for(SimpleNamespace())

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(b"datos").decode("ascii")
        )

        assert result == {"status": "failed"}

    def test_a_dialog_that_explodes_never_raises_into_the_page(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        window = _FakeDialogWindow(dialog_error=RuntimeError("no display"))
        shell, _guard = _shell_for(window)

        result = shell.save_file_bytes(
            "analisis.md", base64.b64encode(b"datos").decode("ascii")
        )

        assert result == {"status": "failed"}

    def test_a_payload_that_is_not_base64_is_a_failure_and_writes_nothing(
        self, monkeypatch, tmp_path
    ):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        target = tmp_path / "salida.bin"
        window = _FakeDialogWindow(dialog_result=(str(target),))
        shell, _guard = _shell_for(window)

        result = shell.save_file_bytes("salida.bin", "not base64!!")

        assert result == {"status": "failed"}
        assert not target.exists()

    def test_a_failed_write_keeps_the_destination_bytes_and_drops_the_temporary(
        self, monkeypatch, tmp_path
    ):
        # The whole point of the temp-and-rename dance: a failure may not
        # truncate the file the analyst already had. The old direct ``open``
        # would have destroyed ``contenido viejo`` before the first new byte.
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        target = tmp_path / "salida.bin"
        target.write_bytes(b"contenido viejo")
        window = _FakeDialogWindow(dialog_result=(str(target),))
        shell, _guard = _shell_for(window)

        def boom(*args, **kwargs):
            raise OSError("rename failed")

        monkeypatch.setattr(desktop.os, "replace", boom)

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(b"nuevo").decode("ascii")
        )

        assert result == {"status": "failed"}
        assert target.read_bytes() == b"contenido viejo"
        # The temporary is not left behind.
        assert [path.name for path in tmp_path.iterdir()] == ["salida.bin"]

    def test_a_payload_that_cannot_be_written_keeps_the_destination(
        self, monkeypatch, tmp_path
    ):
        monkeypatch.setitem(sys.modules, "webview", _FakeDialogWebviewModule())
        target = tmp_path / "salida.bin"
        target.write_bytes(b"contenido viejo")
        window = _FakeDialogWindow(dialog_result=(str(target),))
        shell, _guard = _shell_for(window)

        temporary = tmp_path / ".datara-save-abc.tmp"

        class _ExplodingHandle:
            name = str(temporary)

            def __enter__(self):
                temporary.write_bytes(b"")
                return self

            def __exit__(self, *exc):
                return False

            def write(self, _data):
                raise OSError("disk full")

        monkeypatch.setattr(
            desktop.tempfile,
            "NamedTemporaryFile",
            lambda *args, **kwargs: _ExplodingHandle(),
        )

        result = shell.save_file_bytes(
            "salida.bin", base64.b64encode(b"nuevo").decode("ascii")
        )

        assert result == {"status": "failed"}
        assert target.read_bytes() == b"contenido viejo"
        assert [path.name for path in tmp_path.iterdir()] == ["salida.bin"]


class TestRelaunchSpawn:
    """``_spawn_relaunch``: a detached replacement that outlives this process (S6/H3)."""

    def test_the_replacement_gets_detached_standard_streams(self, monkeypatch):
        # The frozen build is windowed and has no console. If the child inherited
        # the parent's streams it would keep a console or a pipe the dying parent
        # owned alive; DEVNULL makes the docstring's promise true.
        captured: dict = {}

        def fake_popen(command, **kwargs):
            captured["command"] = command
            captured["kwargs"] = kwargs
            return SimpleNamespace()

        monkeypatch.setattr(desktop.subprocess, "Popen", fake_popen)

        desktop._spawn_relaunch(["/opt/datara/datara"])

        assert captured["command"] == ["/opt/datara/datara"]
        assert captured["kwargs"]["stdin"] == subprocess.DEVNULL
        assert captured["kwargs"]["stdout"] == subprocess.DEVNULL
        assert captured["kwargs"]["stderr"] == subprocess.DEVNULL
        assert captured["kwargs"]["close_fds"] is True

    def test_a_child_of_the_shell_does_not_inherit_the_published_url(
        self, monkeypatch, published_app_url_flag
    ):
        # H12: after ``run_desktop`` published the port it bound, the
        # replacement binds a *different* free port and opens its window there.
        # If it inherited the dead port in DATARA_APP_URL, ``publish_app_url``
        # would treat it as an explicit deployment and refuse to overwrite it,
        # the CSRF guard would keep trusting the old origin, and every POST from
        # the live window would come back ``csrf_origin_rejected``.
        captured: dict = {}
        monkeypatch.setattr(
            desktop.subprocess,
            "Popen",
            lambda command, **kwargs: captured.update(kwargs)
            or SimpleNamespace(),
        )
        monkeypatch.delenv("DATARA_APP_URL", raising=False)
        # Exactly the order ``run_desktop`` uses: publish the bound port, then
        # the restart button spawns the replacement.
        desktop.publish_app_url("http://127.0.0.1:53557")

        desktop._spawn_relaunch(["/opt/datara/datara"])

        # ``env=None`` means the child inherits this process's environment, so
        # read the effective value either way: the bug is the leaked old port.
        child_env = captured.get("env", os.environ)
        assert "DATARA_APP_URL" not in child_env
        # It is the whole environment minus that one key, not a blank env.
        assert child_env.get("PATH") == os.environ.get("PATH")

    def test_a_child_of_an_explicit_deployment_keeps_the_configured_url(
        self, monkeypatch, published_app_url_flag
    ):
        # The flip side: a DATARA_APP_URL the operator configured is not this
        # shell's to drop, so the replacement must still inherit it.
        captured: dict = {}
        monkeypatch.setattr(
            desktop.subprocess,
            "Popen",
            lambda command, **kwargs: captured.update(kwargs)
            or SimpleNamespace(),
        )
        monkeypatch.setenv("DATARA_APP_URL", "https://datara.example")
        # The shell does not adopt a configured value; it only reads it back.
        desktop.publish_app_url("http://127.0.0.1:53557")

        desktop._spawn_relaunch(["/opt/datara/datara"])

        child_env = captured.get("env", os.environ)
        assert child_env["DATARA_APP_URL"] == "https://datara.example"


class TestShellRestart:
    """``restart``: a replacement process first, then this window goes away (S6/H3)."""

    def test_starts_the_replacement_before_destroying_the_window(self):
        window = _FakeDialogWindow()
        events: list[str] = []

        def spawn(command) -> None:
            events.append("spawn")

        shell, _guard = _shell_for(window, spawn=spawn)

        assert shell.restart() is True
        # Order is the whole point: the new process must exist before the old
        # window dies, or a failed spawn would close the only copy.
        assert events == ["spawn"]
        assert window.destroyed is True
        assert window.destroy_calls == 1

    def test_a_failed_spawn_leaves_the_window_open(self):
        window = _FakeDialogWindow()

        def spawn(command) -> None:
            raise OSError("no place to run")

        shell, _guard = _shell_for(window, spawn=spawn)

        assert shell.restart() is False
        assert window.destroyed is False
        assert window.destroy_calls == 0

    def test_a_replacement_that_died_immediately_keeps_the_window(self):
        # A successful spawn is not a relaunch: if the child is already gone,
        # destroying the only window would leave the analyst with nothing.
        window = _FakeDialogWindow()

        class _DeadProcess:
            def poll(self):
                return 1

        shell, _guard = _shell_for(window, spawn=lambda command: _DeadProcess())

        assert shell.restart() is False
        assert window.destroyed is False
        assert window.destroy_calls == 0

    def test_a_replacement_that_dies_inside_the_grace_keeps_the_window(self):
        window = _FakeDialogWindow()
        polls = {"count": 0}

        class _FlakyProcess:
            def poll(self):
                polls["count"] += 1
                return None if polls["count"] < 2 else 1

        shell, _guard = _shell_for(window, spawn=lambda command: _FlakyProcess())

        assert shell.restart() is False
        assert window.destroyed is False

    def test_a_living_replacement_lets_the_window_go(self):
        window = _FakeDialogWindow()

        class _LiveProcess:
            def poll(self):
                return None

        shell, _guard = _shell_for(window, spawn=lambda command: _LiveProcess())

        assert shell.restart() is True
        assert window.destroyed is True

    def test_the_replacement_is_asked_for_through_the_same_command(self):
        window = _FakeDialogWindow()
        commands: list[list[str]] = []
        shell, _guard = _shell_for(window, spawn=commands.append)

        shell.restart()

        assert commands == [desktop.relaunch_command()]

    def test_the_close_is_allowed_first_so_the_guard_does_not_refuse_it(self):
        # The guard cancels every unconfirmed close; a restart is a close that
        # must not be refused by the app's own guard.
        window = _FakeDialogWindow()
        runner = _DeferredRunner()
        guard = desktop.CloseGuard(
            lock_state=lambda: desktop.ProfileState.PASSWORDLESS, run_async=runner
        )
        shell = desktop.DesktopShell(guard, spawn=lambda command: None)
        shell.attach(window)

        assert guard.on_closing() is False
        shell.restart()
        assert guard.on_closing() is True
