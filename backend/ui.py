"""Serve the built web app (frontend/dist) from the API process."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles


class _UiFiles(StaticFiles):
    """Everything outside assets/ keeps its name between builds, so it must be revalidated."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if Path(path).parts[:1] != ("assets",):
            response.headers["Cache-Control"] = "no-cache"
        return response


def mount_ui(app: FastAPI, dist: Path) -> bool:
    """Mount `dist` at "/" if it exists. Call after all routes so that they win."""
    if not dist.is_dir():
        return False
    app.mount("/", _UiFiles(directory=dist, html=True), name="ui")
    return True
