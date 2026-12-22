"""serve.py: when to rebuild the UI, and how the server starts and stops."""
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

import pytest

import serve

BACKEND = Path(__file__).resolve().parents[1]

# Runs serve.serve() with a fake mlx runtime: it loads at once and takes 30 s to generate.
# --slow-startup holds the startup check for 3 s.
HELPER = """
import signal, sys, time

# pytest started with `&` passes SIGINT on as ignored; restore what a terminal would give.
signal.signal(signal.SIGINT, signal.default_int_handler)

import mlx_client
import serve

class SlowRuntime:
    def generate_text(self, system, user, max_tokens):
        print("generating", flush=True)
        time.sleep(30)
        return "{}"

def check_installed():
    if "--slow-startup" in sys.argv:
        print("starting", flush=True)
        time.sleep(3)

mlx_client.check_installed = check_installed
mlx_client._load_runtime = lambda repo_id: SlowRuntime()

if "--crash" in sys.argv:  # the main loop runs only once the server has started
    async def crash(server):
        raise RuntimeError("boom after start")
    serve.uvicorn.Server.main_loop = crash

serve.webbrowser.open = lambda url: print("browser opened", flush=True)
serve.serve(int(sys.argv[1]), "--browser" in sys.argv)
"""


# ── staleness ────────────────────────────────────────────────────────────────

def _touch(path: Path, mtime: float) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch()
    os.utime(path, (mtime, mtime))


@pytest.fixture()
def frontend(tmp_path):
    """Sources written at t=1000; no build yet, and no public/ or sw/ folder."""
    for name in ("src/App.jsx", "index.html", "package.json"):
        _touch(tmp_path / name, 1000)
    return tmp_path


def test_stale_when_missing_or_older(frontend):
    assert serve.ui_is_stale(frontend) is True
    _touch(frontend / "dist" / "index.html", 2000)
    assert serve.ui_is_stale(frontend) is False
    _touch(frontend / "src" / "App.jsx", 3000)
    assert serve.ui_is_stale(frontend) is True


def test_dotfiles_do_not_make_it_stale(frontend):
    _touch(frontend / "dist" / "index.html", 2000)
    _touch(frontend / "src" / ".DS_Store", 3000)
    assert serve.ui_is_stale(frontend) is False


# ── building ─────────────────────────────────────────────────────────────────

def _fake_npm(monkeypatch, returncode: int) -> list:
    commands = []

    def run(cmd, **kwargs):
        commands.append(cmd)
        return subprocess.CompletedProcess(cmd, returncode)

    monkeypatch.setattr(serve.subprocess, "run", run)
    return commands


def _installed(frontend: Path, lock_mtime: float, installed_mtime: float) -> None:
    _touch(frontend / "package-lock.json", lock_mtime)
    _touch(frontend / "node_modules" / ".package-lock.json", installed_mtime)


def test_failed_build_stops_with_error(monkeypatch, tmp_path):
    _installed(tmp_path, lock_mtime=1000, installed_mtime=2000)
    _fake_npm(monkeypatch, returncode=1)
    with pytest.raises(SystemExit) as exc:
        serve.build_ui(tmp_path)
    assert exc.value.code != 0


def test_missing_node_modules_installs_first(monkeypatch, tmp_path):
    commands = _fake_npm(monkeypatch, returncode=0)
    serve.build_ui(tmp_path)
    assert commands == [["npm", "ci"], ["npm", "run", "build"]]


def test_changed_lock_file_reinstalls_first(monkeypatch, tmp_path):
    _installed(tmp_path, lock_mtime=2000, installed_mtime=1000)
    commands = _fake_npm(monkeypatch, returncode=0)
    serve.build_ui(tmp_path)
    assert commands == [["npm", "ci"], ["npm", "run", "build"]]


def test_up_to_date_packages_are_not_reinstalled(monkeypatch, tmp_path):
    _installed(tmp_path, lock_mtime=1000, installed_mtime=2000)
    commands = _fake_npm(monkeypatch, returncode=0)
    serve.build_ui(tmp_path)
    assert commands == [["npm", "run", "build"]]


# ── running (real processes) ─────────────────────────────────────────────────

def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _env(tmp_path, **extra) -> dict:
    return {
        **os.environ,
        "PYTHONPATH": str(BACKEND),
        "DB_PATH": str(tmp_path / "serve.db"),
        "UI_DIST": str(tmp_path / "no-dist"),
        "LLM_BACKEND": "mlx",
        "GENERATE_BUTTONS": "1",        # one test starts a generation
        **extra,
    }


def _wait_for(condition, proc, output: Path, timeout: float = 20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        assert proc.poll() is None, f"server exited early:\n{output.read_text()}"
        if condition():
            return
        time.sleep(0.05)
    pytest.fail(f"timed out:\n{output.read_text()}")


def _healthy(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as r:
            return r.status == 200
    except OSError:
        return False


@contextmanager
def _server(tmp_path, port: int, name: str = "server"):
    """A running helper server; yields (process, output file) and always cleans up."""
    helper = tmp_path / "helper.py"
    helper.write_text(HELPER)
    output = tmp_path / f"{name}.log"
    with output.open("w") as log:
        proc = subprocess.Popen(
            [sys.executable, str(helper), str(port)],
            cwd=tmp_path, env=_env(tmp_path), stdout=log, stderr=subprocess.STDOUT,
        )
    try:
        _wait_for(lambda: _healthy(port), proc, output)
        yield proc, output
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()


def test_ctrl_c_during_startup_announces_nothing(tmp_path):
    helper = tmp_path / "helper.py"
    helper.write_text(HELPER)
    output = tmp_path / "startup.log"
    with output.open("w") as log:
        proc = subprocess.Popen(
            [sys.executable, str(helper), str(_free_port()), "--slow-startup", "--browser"],
            cwd=tmp_path, env=_env(tmp_path), stdout=log, stderr=subprocess.STDOUT,
        )
    try:
        _wait_for(lambda: "\nstarting\n" in "\n" + output.read_text(), proc, output)
        proc.send_signal(signal.SIGINT)
        assert proc.wait(timeout=15) == 0
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
    text = output.read_text()
    assert "Application startup complete" in text  # it did get as far as `started`
    assert "Grammar Academy:" not in text
    assert "browser opened" not in text


def test_server_crash_is_reported_and_exits_1(tmp_path):
    helper = tmp_path / "helper.py"
    helper.write_text(HELPER)
    result = subprocess.run(
        [sys.executable, str(helper), str(_free_port()), "--crash"],
        cwd=tmp_path, env=_env(tmp_path), capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 1
    assert "Traceback" in result.stderr
    assert "boom after start" in result.stderr


def test_port_in_use_exits_1(tmp_path):
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]
        # The real command. An invalid backend means a regression can't load the model.
        result = subprocess.run(
            [sys.executable, str(BACKEND / "serve.py"), "--no-browser"],
            cwd=tmp_path, env=_env(tmp_path, PORT=str(port), LLM_BACKEND="none"),
            capture_output=True, text=True, timeout=60,
        )
    assert result.returncode == 1
    assert "already running" in result.stderr
    assert f"http://localhost:{port}" in result.stderr


def test_restart_right_after_quitting(tmp_path):
    port = _free_port()
    with _server(tmp_path, port, "first") as (proc, _):
        assert _healthy(port)
        proc.send_signal(signal.SIGINT)
        assert proc.wait(timeout=10) == 0
    with _server(tmp_path, port, "second"):
        assert _healthy(port)


def test_ctrl_c_during_generation_exits_quickly(tmp_path):
    port = _free_port()
    body = {"lang": "es", "level": "A1", "topic_id": "t", "topic_title": "T",
            "topic_desc": "D", "count": 1}
    with _server(tmp_path, port) as (proc, output):
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/pregenerate", data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        urllib.request.urlopen(request, timeout=5).close()
        _wait_for(lambda: "\ngenerating\n" in output.read_text(), proc, output)
        time.sleep(1)
        proc.send_signal(signal.SIGINT)
        assert proc.wait(timeout=6) == 0
