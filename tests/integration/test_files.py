"""Integration test: a moved install still serves its files (rutas-movidas S1).

Before the fix the move copied ``datara.db`` verbatim, so every ``files`` row
kept pointing at the folder the install came from; the download handler's
``UPLOADS_DIR`` guard then answered 404 for every file uploaded before the
move. This boots a real install, uploads a file, moves the folder, boots the
destination and downloads the SAME file: the 200 is only possible because the
move rewrote the stored path onto the destination uploads.
"""

from __future__ import annotations

import sys

from fastapi.testclient import TestClient

from server.api.main import app
from server.services.data_folder_move import move_data_folder
from tests.test_helpers import register_verified


def _isolate_os_dir(tmp_path, monkeypatch) -> None:
    """Keep the pointer and the OS default data dir inside ``tmp_path``."""
    home = tmp_path / "home"
    home.mkdir()
    xdg = tmp_path / "xdg"
    xdg.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("XDG_DATA_HOME", str(xdg))
    monkeypatch.setattr(sys, "platform", "linux")


def test_download_after_move_returns_the_same_bytes(tmp_path, monkeypatch):
    _isolate_os_dir(tmp_path, monkeypatch)
    source = tmp_path / "source"
    source.mkdir()
    destination = tmp_path / "destination"
    destination.mkdir()

    import server.api.routers.files as files_router

    content = b"name,age\nAlice,30\n"

    # Boot 1: a real install that uploads one file through the API.
    monkeypatch.setenv("DATARA_DB_PATH", str(source / "datara.db"))
    monkeypatch.setenv("DATARA_UPLOADS_DIR", str(source / "uploads"))
    monkeypatch.setattr(files_router, "UPLOADS_DIR", source / "uploads")

    with TestClient(app) as client:
        login = register_verified(client, "move-download@datara.local")
        client.headers["Cookie"] = login.headers["set-cookie"]
        session = client.post("/api/sessions", json={"title": "move"})
        assert session.status_code == 201, session.text
        uploaded = client.post(
            f"/api/sessions/{session.json()['id']}/files",
            files={"file": ("data.csv", content, "text/csv")},
        )
        assert uploaded.status_code == 201, uploaded.text
        file_id = uploaded.json()["id"]
        # The file was servable before the move; the point is that it still is.
        served = client.get(f"/api/files/{file_id}/download")
        assert served.status_code == 200, served.text
        assert served.content == content
        cookie = client.headers["Cookie"]

    # Move the whole install, then point the app at the destination.
    move_data_folder(source, destination)
    monkeypatch.setenv("DATARA_DB_PATH", str(destination / "datara.db"))
    monkeypatch.setenv("DATARA_UPLOADS_DIR", str(destination / "uploads"))
    monkeypatch.setattr(files_router, "UPLOADS_DIR", destination / "uploads")

    # Boot 2: the same file, now served from the destination uploads.
    with TestClient(app) as client:
        client.headers["Cookie"] = cookie
        response = client.get(f"/api/files/{file_id}/download")
        assert response.status_code == 200, response.text
        assert response.content == content
