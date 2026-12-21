"""S1-S3: the local lock is mandatory on the SERVER, not only on the screen.

Until now the lock step was a frontend gate: nothing on the API refused a local
profile without a password, so a direct call (or any client that skipped the
step) still reached the data. These tests pin the rule the server now charges:

* S1/S2 -- a local profile with no ``password_hash`` gets 403 with the machine
  code ``lock_required`` on every ``/api/*`` data route; only the identity,
  state and release surfaces stay reachable (``/api/auth/*``,
  ``/api/data-folder``, ``/api/app-config``, ``/api/releases``). The inventory
  test is fail-closed: a new router added without the gate turns it red.
* S3 -- the guard reads the ABSENCE OF THE PASSWORD, never the
  ``lock_step_answered`` flag: a profile that already said "not now" (flag=1,
  no password) hits the same wall on the next boot, without touching its row.

The tests boot the REAL app through its lifespan against a throwaway database,
because the gate is wired at ``include_router`` time in ``server/api/main.py``
-- a minimal app with one router wired by hand would prove nothing.
"""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

from server.api import store as api_store
from server.api.deps import LOCK_REQUIRED_CODE, require_local_lock
from server.api.main import app
from tests.test_helpers import register_verified

PASSWORD = "correct horse battery"

# A data route: chats belong to the profile and must never be served unlocked.
DATA_ROUTE = "/api/sessions"
STATUS_URL = "/api/auth/local-profile"

# S2: what stays reachable while the lock is off. The wall itself (login,
# register, open, rescue, local-profile status) and the two surfaces the SPA
# needs to boot and to offer the update. Everything else is data.
UNGATED_PREFIXES = (
    "/api/auth",
    "/api/data-folder",
    "/api/app-config",
    "/api/releases",
)


def _boot(tmp_path, monkeypatch, mode: str) -> TestClient:
    """A client whose lifespan boots the real app against its own database."""
    monkeypatch.setenv("DATARA_MODE", mode)
    monkeypatch.setenv(
        "DATARA_DB_PATH", str(tmp_path / f"lock-gate-{mode}" / "datara.db")
    )
    return TestClient(app)


@pytest.fixture
def client(tmp_path, monkeypatch):
    """The real app in local mode, on a database nobody else shares."""
    with _boot(tmp_path, monkeypatch, "local") as c:
        yield c


def _mark_lock_step_answered(profile_id: int) -> bool:
    """Fabricate the legacy "answered not now" row with a direct UPDATE.

    The route that used to write this flag is gone (S4), and the store method
    that backed it went with the route, so the only way to build the pre-T3
    state is the raw column. This is deliberately NOT the public interface:
    the test needs the row a legacy install left behind, and it proves the
    guard reads the password rather than that flag. Returns True if a row
    changed, mirroring the removed helper.
    """

    async def _write() -> bool:
        cursor = await api_store._store.conn.execute(
            "UPDATE users SET lock_step_answered = 1 "
            "WHERE id = ? AND kind = 'local'",
            (profile_id,),
        )
        await api_store._store.conn.commit()
        return cursor.rowcount > 0

    return asyncio.run(_write())


def _is_ungated_prefix(path: str) -> bool:
    return any(
        path == prefix or path.startswith(prefix + "/")
        for prefix in UNGATED_PREFIXES
    )


def _wired_api_routes() -> dict[str, bool]:
    """Every ``/api/*`` path the app actually serves -> is it lock-gated?

    Walks ``app.routes``. FastAPI 0.141 defers the flattening of
    ``include_router``: the list holds one ``_IncludedRouter`` per call, and the
    effective route (prefix plus the router-level dependencies passed at
    include time) is computed on demand by ``effective_candidates()``. The
    collector is shape-generic on purpose -- the control test below pins that a
    shape change cannot turn this into a scan that sees nothing.
    """
    found: dict[str, bool] = {}

    def collect(node) -> None:
        candidates = getattr(node, "effective_candidates", None)
        if callable(candidates):
            for candidate in candidates():
                collect(candidate)
            return
        path = getattr(node, "path", "")
        if not isinstance(path, str) or not path.startswith("/api/"):
            return
        carries = any(
            getattr(dependency, "dependency", None) is require_local_lock
            for dependency in getattr(node, "dependencies", [])
        )
        # A path may carry several methods; the gate is all-or-nothing there.
        found[path] = found.get(path, True) and carries

    for route in app.routes:
        collect(route)
    return found


def _data_api_routes() -> dict[str, bool]:
    """The ``/api/*`` routes the lock gates, i.e. everything not allowlisted."""
    return {
        path: gated
        for path, gated in _wired_api_routes().items()
        if not _is_ungated_prefix(path)
    }


class TestTheServerChargesTheLock:
    def test_a_data_route_is_refused_until_the_lock_is_on(self, client):
        created = client.post("/api/auth/local-profile", json={"name": "Ana"})
        assert created.status_code == 201

        refused = client.get(DATA_ROUTE)

        assert refused.status_code == 403
        assert refused.json()["detail"] == {
            "code": "lock_required",
            "message": (
                "Tu perfil necesita una contraseña antes de poder ver los datos."
            ),
        }

        locked = client.post(
            "/api/auth/local-profile/lock", json={"password": PASSWORD}
        )
        assert locked.status_code == 200

        allowed = client.get(DATA_ROUTE)

        assert allowed.status_code == 200
        assert allowed.json() == []

    def test_the_wall_and_its_state_surfaces_stay_reachable(self, client):
        """S2, preserve: the lock must not close the door it is asking you to use.

        A wall nobody can knock on is a locked-out install: the SPA has to read
        the identity state and the deployment state to offer the step at all.
        """
        created = client.post("/api/auth/local-profile", json={"name": "Ana"})
        assert created.status_code == 201

        for url in (STATUS_URL, "/api/app-config"):
            assert client.get(url).status_code == 200, url

        # The wall and its routes keep working: the status already said the
        # profile is unlocked, and turning the lock on remains allowed.
        assert client.get(STATUS_URL).json()["lock_required"] is True

    def test_a_hosted_account_is_never_gated(self, tmp_path, monkeypatch):
        """S2: only ``kind="local"`` pays; an email account is untouched."""
        with _boot(tmp_path, monkeypatch, "hosted") as hosted:
            register_verified(hosted, "ana@example.com", PASSWORD)

            assert hosted.get(DATA_ROUTE).status_code == 200


class TestTheGuardLooksAtThePassword:
    def test_a_declined_step_still_reaches_the_wall(self, client):
        """S3: ``lock_step_answered=1`` and no password is still a wall."""
        created = client.post("/api/auth/local-profile", json={"name": "Ana"})
        assert created.status_code == 201
        profile_id = created.json()["id"]

        # The row a pre-T3 install wrote when the analyst chose "not now".
        assert _mark_lock_step_answered(profile_id) is True

        status = client.get(STATUS_URL)

        assert status.status_code == 200
        assert status.json()["locked"] is False
        assert status.json()["lock_step_pending"] is False
        assert status.json()["lock_required"] is True

        refused = client.get(DATA_ROUTE)

        assert refused.status_code == 403
        assert refused.json()["detail"]["code"] == "lock_required"


class TestEveryDataRouteIsGated:
    def test_no_data_route_is_reachable_without_the_gate(self):
        routes = _data_api_routes()

        # The scan has to see a real surface, or the assertion below is void.
        assert len(routes) >= 20
        assert DATA_ROUTE in routes

        ungated = sorted(path for path, gated in routes.items() if not gated)

        assert ungated == []

    def test_the_scan_can_see_an_ungated_route(self):
        """Control: the same collector must FIND a route that is not gated.

        Without this, a check that matched nothing would pass green while
        gating nothing at all.
        """
        routes = _wired_api_routes()

        assert routes, "no API route found: the scan itself is broken"
        assert any(_data_api_routes().values()), "no gated route found either"

        release = "/api/releases/latest"

        assert release in routes, "the allowlisted release route is missing"
        assert routes[release] is False
        assert LOCK_REQUIRED_CODE == "lock_required"
