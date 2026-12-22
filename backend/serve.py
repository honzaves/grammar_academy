"""Run the whole app as one process: build the UI if it is stale, then serve it with the API."""
import argparse
import logging
import os
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

HOST = "127.0.0.1"
DEFAULT_PORT = 8001
FRONTEND = Path(__file__).resolve().parent.parent / "frontend"

_SOURCE_DIRS = ("src", "public", "sw")
_SOURCE_FILES = ("index.html", "db-viewer.html", "vite.config.js",
                 "package.json", "package-lock.json")


# ── Building the UI ───────────────────────────────────────────────────────────

def ui_is_stale(frontend: Path) -> bool:
    """True if there is no build, or any source is newer than it. Dotfiles don't count."""
    built = frontend / "dist" / "index.html"
    if not built.is_file():
        return True
    sources = [frontend / name for name in _SOURCE_FILES]
    for name in _SOURCE_DIRS:
        folder = frontend / name
        sources += [
            path for path in folder.rglob("*")
            if not any(part.startswith(".") for part in path.relative_to(folder).parts)
        ]
    built_at = built.stat().st_mtime
    return any(path.is_file() and path.stat().st_mtime > built_at for path in sources)


def _needs_install(frontend: Path) -> bool:
    """True if node_modules is missing or older than the lock file.

    npm rewrites node_modules/.package-lock.json on every install.
    """
    installed = frontend / "node_modules" / ".package-lock.json"
    if not installed.is_file():
        return True
    lock = frontend / "package-lock.json"
    return lock.is_file() and lock.stat().st_mtime > installed.stat().st_mtime


def build_ui(frontend: Path) -> None:
    """`npm run build`, installing dependencies first if needed. Exits on failure."""
    commands = [["npm", "run", "build"]]
    if _needs_install(frontend):
        commands.insert(0, ["npm", "ci"])
    for command in commands:
        if subprocess.run(command, cwd=frontend).returncode != 0:
            sys.exit(f"`{' '.join(command)}` failed, not starting. See the error above.")


# ── Serving ───────────────────────────────────────────────────────────────────

def _bind(port: int) -> socket.socket:
    """Claim the port up front, so a second start fails before doing any work."""
    sock = socket.socket()
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)  # allow a quick restart
    try:
        sock.bind((HOST, port))
    except OSError:
        sys.exit(f"Port {port} is in use. Grammar Academy may be already running: "
                 f"http://localhost:{port}")
    return sock


def _announce(server: uvicorn.Server, port: int, open_browser: bool) -> None:
    while not server.started:
        time.sleep(0.1)
    if server.should_exit:  # Ctrl+C during startup: uvicorn still finishes starting
        return
    url = f"http://localhost:{port}"
    print(f"Grammar Academy: {url}  (Ctrl+C to quit)", flush=True)
    if open_browser:
        webbrowser.open(url)


def _run(sock: socket.socket, port: int, open_browser: bool) -> None:
    import main  # only now: it mounts frontend/dist on import

    server = uvicorn.Server(uvicorn.Config(main.app, timeout_graceful_shutdown=3))
    threading.Thread(target=_announce, args=(server, port, open_browser), daemon=True).start()
    crashed = False
    try:
        server.run(sockets=[sock])
    except KeyboardInterrupt:
        pass
    except Exception:  # log here: os._exit below would discard the traceback
        logging.getLogger("course").exception("Server crashed")
        crashed = True
    finally:
        # A normal exit would wait for the generation running on the mlx thread.
        logging.shutdown()
        os._exit(1 if crashed else 0 if server.started else 3)


def serve(port: int, open_browser: bool) -> None:
    """Serve on `port` without building the UI. Ends the process."""
    _run(_bind(port), port, open_browser)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Grammar Academy.")
    parser.add_argument("--no-browser", action="store_true", help="don't open the browser")
    args = parser.parse_args()
    port = int(os.getenv("PORT") or DEFAULT_PORT)

    sock = _bind(port)
    if ui_is_stale(FRONTEND):
        build_ui(FRONTEND)
    _run(sock, port, not args.no_browser)


if __name__ == "__main__":
    main()
