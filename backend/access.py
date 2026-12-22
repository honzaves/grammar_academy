"""
Which requests are answered when the server is called by another name than localhost: the
phone through `tailscale serve`, or a website that points its own name at this Mac. They get
the app's files and the phone's two endpoints; the others can load the model or delete content.

This is no login: a program that sends a false Host header gets through.

Also what is refused while the generate buttons are switched off.
"""
import posixpath
import re

from fastapi import HTTPException
from starlette.responses import JSONResponse

import config

_LOCAL_HOST = re.compile(rb"(localhost|127\.0\.0\.1|\[::1\])(:\d+)?", re.IGNORECASE)
_PHONE_ENDPOINTS = {("POST", "/api/offline/sync"), ("GET", "/api/offline/content")}
_REFUSED = ("/api/", "/docs", "/redoc", "/openapi.json")    # and all paths that begin so


def _is_local(scope) -> bool:
    hosts = [value for name, value in scope["headers"] if name == b"host"]
    return len(hosts) == 1 and _LOCAL_HOST.fullmatch(hosts[0]) is not None


def _is_open(scope) -> bool:
    path = scope["path"]        # decoded, the same text the router matches
    if (scope["method"], path) in _PHONE_ENDPOINTS:
        return True
    # StaticFiles tidies the path, and the Mac's file system ignores case.
    file = posixpath.basename(posixpath.normpath(path)).lower()
    return not path.startswith(_REFUSED) and file != "db-viewer.html"


class HostCheck:
    """ASGI middleware. Add it last, so that it runs before everything else."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        app = self.app
        if scope["type"] == "http" and not (_is_local(scope) or _is_open(scope)):
            app = JSONResponse({"detail": "Only available on the Mac itself."}, status_code=403)
        await app(scope, receive, send)


def require_generate_buttons() -> None:
    """
    Dependency of the endpoints behind the generate buttons. Hiding the buttons is not enough:
    a tab opened earlier still shows them.
    """
    if not config.GENERATE_BUTTONS:
        raise HTTPException(403, "Switched off: see GENERATE_BUTTONS in backend/config.py.")
