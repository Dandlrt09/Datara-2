"""The desktop entry point: two hats, a free port, and a window that owns the process.

``run_desktop`` is tested against a real uvicorn server on a real loopback
socket, with the window replaced by a callable. That is the seam that matters:
the promise being pinned is "when the window closes, the server is gone", and
the only honest way to check it is to watch the port afterwards.
"""

from __future__ import annotations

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
    lives in a plain object with an injected ``is_locked`` reader and an injected
    thread hand-off. pywebview calls ``closing`` on the GUI thread, where
    ``evaluate_js``/``destroy`` deadlock (pywebview #1699; PR #1844 unreleased),
    so what is pinned is: the handler never probes or touches the window on the
    calling thread; the worker it hands off to probes, then warns a passwordless
    profile or lets a locked/incomplete close through.
    """

    def _guard(self, *, locked: bool, warn_rendered: bool = True):
        window = _FakeWindow(warn_rendered=warn_rendered)
        runner = _DeferredRunner()
        probes: list[bool] = []

        def is_locked() -> bool:
            probes.append(True)
            return locked

        guard = desktop.CloseGuard(is_locked=is_locked, run_async=runner)
        guard.attach(window)
        return guard, window, runner, probes

    def test_on_closing_returns_immediately_without_touching_the_window(self):
        guard, window, runner, probes = self._guard(locked=False)

        assert guard.on_closing() is False
        # Nothing happened on the calling thread: no probe (no blocking I/O) and
        # no window API call (no deadlock), only a hand-off.
        assert probes == []
        assert window.evaluated == []
        assert window.destroyed is False
        assert len(runner.pending) == 1

    def test_the_worker_warns_a_passwordless_profile(self):
        guard, window, runner, probes = self._guard(locked=False)

        guard.on_closing()
        runner.run()

        assert probes == [True]
        assert window.evaluated == [desktop.CLOSE_GUARD_WARN_EXPRESSION]
        # The warning is on screen; the window stays open for the analyst.
        assert window.destroyed is False
        assert guard.on_closing() is False

    def test_the_worker_allows_a_locked_profile_and_destroys_the_window(self):
        guard, window, runner, probes = self._guard(locked=True)

        assert guard.on_closing() is False
        runner.run()

        assert probes == [True]
        assert window.evaluated == []
        assert window.destroyed is True
        # The allow flag survives, so a second close event passes straight through.
        assert guard.on_closing() is True

    def test_a_confirmed_close_is_allowed_and_destroys_the_window(self):
        guard, window, _runner, _probes = self._guard(locked=False)

        guard.confirm_close()

        assert window.destroyed is True
        assert guard.on_closing() is True

    def test_the_worker_allows_when_the_warning_renders_nothing(self):
        # The app was still booting: evaluate_js answered falsy, so nothing is
        # on screen to click and the worker must let the close through.
        guard, window, runner, _probes = self._guard(locked=False, warn_rendered=False)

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
        guard = desktop.CloseGuard(is_locked=lambda: False, run_async=runner)
        guard.attach(window)

        guard.on_closing()
        runner.run()

        assert window.destroyed is True
        assert guard.on_closing() is True


class TestProfileIsLockedProbe:
    """The loopback question the synchronous ``closing`` handler asks."""

    def test_reports_the_lock_state_the_endpoint_answers(self, monkeypatch):
        def fake_urlopen(url: str, timeout: float | None = None):
            assert url.endswith("/api/auth/local-profile")

            class _Response:
                def __enter__(self):
                    return io.BytesIO(json.dumps({"locked": False}).encode())

                def __exit__(self, *exc):
                    return False

            return _Response()

        monkeypatch.setattr(desktop.urllib.request, "urlopen", fake_urlopen)

        assert desktop._profile_is_locked("http://127.0.0.1:8000") is False

    def test_a_probe_that_cannot_reach_the_server_reads_as_locked(self):
        # Fail open: a guard that could not confirm the profile is passwordless
        # must never trap the analyst in a window they cannot close.
        sock = desktop.bind_loopback_socket()
        port = sock.getsockname()[1]
        sock.close()

        assert desktop._profile_is_locked(f"http://127.0.0.1:{port}") is True


class TestWebviewWindowWiring:
    """The adapter pywebview sees: capture the window, attach ``closing``, expose js_api."""

    def test_captures_the_window_and_subscribes_the_closing_handler(self, monkeypatch):
        window = _FakeWindow()
        webview = _FakeWebviewModule(window)
        monkeypatch.setitem(sys.modules, "webview", webview)
        monkeypatch.setattr(desktop, "_profile_is_locked", lambda url: False)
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
        monkeypatch.setattr(desktop, "_profile_is_locked", lambda url: True)
        monkeypatch.setattr(desktop, "_start_daemon_thread", lambda target: target())

        desktop._open_webview_window("http://127.0.0.1:8000")

        handler = window.events.closing.handlers[0]
        assert handler() is False
        assert window.evaluated == []
        assert window.destroyed is True
        # The allow flag survives, so a later close event is not re-deferred.
        assert handler() is True
