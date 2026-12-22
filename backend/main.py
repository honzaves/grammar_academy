import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware

# ── Logging ───────────────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("course")

# ── Config ────────────────────────────────────────────────────────────────────

import config
from config import OLLAMA_URL, DEFAULT_MODEL

# ── Re-exports (unit tests import these via main) ─────────────────────────────

from duplicate import _normalise, _levenshtein, _similarity, is_near_duplicate  # noqa: F401
from theory import build_theory_prompt  # noqa: F401
from exercises import build_exercise_prompt  # noqa: F401

from access import HostCheck
from ui import mount_ui

# ── Backend readiness (hard fail at startup) ──────────────────────────────────

async def _validate_backend_at_startup() -> None:
    """Verify the selected LLM backend is available; raise to abort boot if not."""
    backend = config.LLM_BACKEND
    if backend == "mlx":
        import mlx_client
        try:
            mlx_client.check_installed()
        except mlx_client.MlxError as exc:
            raise RuntimeError(f"mlx backend unavailable at startup: {exc}") from exc
        log.info("[startup] LLM_BACKEND=mlx — backend ready, %s loads on first use",
                 config.MLX_MODEL)
    elif backend == "ollama":
        base = OLLAMA_URL.split("/api/")[0]
        log.info("[startup] LLM_BACKEND=ollama — checking server at %s …", base)
        import httpx
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                (await client.get(base)).raise_for_status()
        except Exception as exc:
            raise RuntimeError(f"ollama backend unreachable at {base}: {exc}") from exc
        log.info("[startup] ollama reachable — backend ready")
    else:
        raise RuntimeError(f"Invalid LLM_BACKEND={backend!r} — expected 'mlx' or 'ollama'")


@asynccontextmanager
async def lifespan(app: "FastAPI"):
    await _validate_backend_at_startup()
    unloader = None
    if config.LLM_BACKEND == "mlx" and config.MLX_IDLE_UNLOAD > 0:
        import mlx_client
        unloader = asyncio.create_task(mlx_client.unload_loop(
            config.MLX_IDLE_UNLOAD, min(60, config.MLX_IDLE_UNLOAD)))
    try:
        yield
    finally:
        if unloader:
            unloader.cancel()
            with suppress(asyncio.CancelledError):
                await unloader


# ── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(title="Language Course API", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)   # the phone downloads all content at once
app.add_middleware(HostCheck)       # after the others: the last one added runs first

# ── Database ──────────────────────────────────────────────────────────────────

from database import init_db

init_db()

# ── Routes ────────────────────────────────────────────────────────────────────

from routes import cache, db_viewer, exercises as exercise_routes, offline, progress, settings, theory as theory_routes

app.include_router(theory_routes.router)
app.include_router(exercise_routes.router)
app.include_router(progress.router)
app.include_router(settings.router)
app.include_router(cache.router)
app.include_router(db_viewer.router)
app.include_router(offline.router)


@app.get("/api/health")
def health():
    active_model = config.MLX_MODEL if config.LLM_BACKEND == "mlx" else DEFAULT_MODEL
    return {"status": "ok", "backend": config.LLM_BACKEND,
            "model": active_model, "ollama": OLLAMA_URL,
            "generate_buttons": config.GENERATE_BUTTONS}


# ── Built web app (keep last: the mount at "/" catches every path not matched above) ──

mount_ui(app, Path(config.UI_DIST))
