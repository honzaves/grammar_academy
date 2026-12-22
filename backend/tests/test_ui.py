"""The built web app served by FastAPI, plus the settings that make that work."""
import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ui import mount_ui

BACKEND = Path(__file__).resolve().parents[1]
INDEX = "<!doctype html><title>Grammar Academy</title>"


@pytest.fixture()
def app():
    app = FastAPI()

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    return app


@pytest.fixture()
def dist(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(INDEX)
    (dist / "sw.js").write_text("// worker")
    (dist / "assets" / "a.js").write_text("// asset")
    return dist


def test_serves_ui_and_api_routes_win(app, dist):
    assert mount_ui(app, dist) is True
    client = TestClient(app)
    assert client.get("/").text == INDEX
    assert client.get("/").headers["cache-control"] == "no-cache"
    assert client.get("/sw.js").headers["cache-control"] == "no-cache"
    asset = client.get("/assets/a.js")
    assert asset.status_code == 200
    assert "cache-control" not in asset.headers
    assert client.get("/api/health").json() == {"status": "ok"}


def test_no_build_means_no_ui(app, tmp_path):
    assert mount_ui(app, tmp_path / "missing") is False
    assert TestClient(app).get("/").status_code == 404


def test_no_cors_header(client):
    r = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers


def test_db_path_does_not_depend_on_cwd(tmp_path):
    # A subprocess: reloading config here would leave later tests on the real database.
    # It imports config only, never main, so no database is opened or created.
    env = {k: v for k, v in os.environ.items() if k != "DB_PATH"}
    env["PYTHONPATH"] = str(BACKEND)
    out = subprocess.run(
        [sys.executable, "-c", "import config; print(config.DB_PATH)"],
        cwd=tmp_path, env=env, capture_output=True, text=True, check=True, timeout=30,
    )
    assert out.stdout.strip() == str(BACKEND / "course.db")
