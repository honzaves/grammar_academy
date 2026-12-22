"""What the server answers when it is called by another name than localhost."""
import asyncio
import re

import pytest

from ui import mount_ui

PHONE = "mac.example.ts.net:8444"
LOCAL = "localhost:8001"
PHONE_ENDPOINTS = {("POST", "/api/offline/sync"), ("GET", "/api/offline/content")}
RESULT = {"lang": "de", "topic_id": "de_a1_1", "correct": True, "streak": 1}


@pytest.fixture()
def app(client, tmp_path):
    """The real app, with a built UI."""
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    for name in ("index.html", "db-viewer.html", "sw.js", "manifest.webmanifest", "assets/a.js"):
        (dist / name).write_text(name)
    mount_ui(client.app, dist)
    return client.app


def ask(app, path, host=PHONE, method="GET"):
    """The status for exactly this path. The test client would tidy it up, and add a missing Host."""
    scope = {
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "root_path": "", "query_string": b"",
        "headers": [] if host is None else [(b"host", host.encode())],
    }
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    asyncio.run(app(scope, receive, send))
    return sent[0]["status"]


@pytest.mark.parametrize("host", [
    "localhost", "localhost:8001", "127.0.0.1", "127.0.0.1:5000", "[::1]", "[::1]:8001", "LocalHost:8001",
])
def test_the_mac_itself_gets_everything(app, host):
    for path in ("/api/health", "/api/progress", "/docs", "/openapi.json", "/db-viewer.html", "/"):
        assert ask(app, path, host) == 200, path


@pytest.mark.parametrize("host", [
    PHONE, "evil.example:8001", "localhost.evil.example", "evil.example:localhost", "evil-localhost",
    "127.0.0.1.evil.example:8001", "localhost:8001@evil.example", "192.168.1.5:8001", "::1", "", None,
])
def test_any_other_host_is_refused(app, host):
    assert ask(app, "/api/progress", host) == 403
    assert ask(app, "/", host) == 200


def test_two_hosts_are_refused(client):
    headers = [("Host", "localhost"), ("Host", "evil.example")]
    assert client.get("/api/progress", headers=headers).status_code == 403


def test_the_refusal_says_why(client):
    r = client.get("/api/progress", headers={"Host": PHONE})
    assert (r.status_code, r.json()) == (403, {"detail": "Only available on the Mac itself."})


def test_every_endpoint_but_the_phones_is_refused(app):
    seen = set()
    for route in app.routes:
        for method in getattr(route, "methods", None) or ():
            endpoint = (method, route.path)
            seen.add(endpoint)
            status = ask(app, re.sub(r"{\w+}", "1", route.path), method=method)
            assert (status == 403) == (endpoint not in PHONE_ENDPOINTS), (endpoint, status)
    assert PHONE_ENDPOINTS < seen and len(seen) > 20


@pytest.mark.parametrize("path", [
    "/docs", "/docs/", "/docs/oauth2-redirect", "/docs\n", "/redoc", "/redoc\n", "/openapi.json",
    "/openapi.json\n", "/api/", "/api/no-such-thing", "/api/offline/sync", "/api/offline/content/",
    "/api/offline/content\n", "/db-viewer.html", "/db-viewer.html/", "//db-viewer.html",
    "/DB-Viewer.html", "/assets/../db-viewer.html", "/db-viewer.html/.", "/../dist/db-viewer.html",
])
def test_refused_paths(app, path):
    assert ask(app, path) == 403


def test_an_encoded_path_is_refused_too(client):
    for path in ("/api/%70rogress", "/%61pi/progress", "/%64ocs", "/db%2Dviewer.html"):
        assert client.get(path, headers={"Host": PHONE}).status_code == 403, path


def test_the_phone_gets_the_app_and_its_two_endpoints(client, app):
    phone = {"Host": PHONE}
    for path in ("/", "/index.html", "/sw.js", "/manifest.webmanifest", "/assets/a.js"):
        assert client.get(path, headers=phone).status_code == 200, path
    assert client.get("/api/offline/content", headers=phone).json()["exercises"] == []
    assert client.post("/api/offline/sync", json={"results": []}, headers=phone).json()["applied"] == []


def test_a_refused_request_changes_nothing(client):
    client.post("/api/progress", json=RESULT)
    client.post("/api/theory", json={"lang": "de", "level": "A1", "topic_id": "de_a1_1",
                                     "topic_title": "T", "topic_desc": "D"})
    before = client.get("/api/db/overview").json(), client.get("/api/progress").json()
    assert before[0]["counts"]["theory"] == 1
    phone = {"Host": PHONE}
    assert client.delete("/api/theory/de", headers=phone).status_code == 403
    assert client.delete("/api/theory/de/de_a1_1", headers=phone).status_code == 403
    assert client.post("/api/progress", json=RESULT, headers=phone).status_code == 403
    assert (client.get("/api/db/overview").json(), client.get("/api/progress").json()) == before
    client.delete("/api/theory/de")         # the same request from the Mac itself
    assert client.get("/api/db/overview").json()["counts"]["theory"] == 0


@pytest.mark.parametrize("content_type", ["text/plain", None])
def test_json_must_say_that_it_is_json(client, content_type):
    """Another website can send these two without asking the server first."""
    headers = {"Content-Type": content_type} if content_type else {}
    r = client.post("/api/progress", headers=headers,
                    content=b'{"lang": "de", "topic_id": "de_a1_1", "correct": true, "streak": 1}')
    assert r.status_code == 422
    assert client.get("/api/progress").json() == {}
